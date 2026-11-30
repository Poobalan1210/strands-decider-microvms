"""One URL in front of a pool of Strands Decider MicroVMs.

A Lambda function behind a function URL. For each request it:

1. checks the caller's API key (SHA-256 hashes stored in DynamoDB),
2. picks a MicroVM: the oldest idle one, else the least busy one,
3. launches another MicroVM when every one already has SCALE_AT requests queued
   (up to MAX_VMS), while the current request goes to the least busy one,
4. forwards the request with a MicroVM auth token and returns the answer.

MicroVMs that get no traffic suspend (which stops compute billing) and resume on their next
request: burst MicroVMs after IDLE_SECONDS, base ones after BASE_IDLE_SECONDS. Burst
MicroVMs terminate after BURST_SUSPENDED_SECONDS suspended; base MicroVMs live out the
8-hour MicroVM maximum. A scheduled invocation
({"maintain": true}, every 5 minutes) keeps MIN_VMS alive, replaces MicroVMs near the end
of their lifetime, and drops stale records.

In-flight requests are leases on each MicroVM's record, so every router instance sees the
same load. A lease expires on its own if a router dies mid-request.

Table layout (pk, sk): ("pool", <microvm id>) per MicroVM, ("key", <sha256 of API key>)
per key, ("lock", "scale") for the launch lock.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import time
import traceback
import urllib.error
import urllib.request
import uuid
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import BotoCoreError, ClientError

TABLE = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
MVM = boto3.client("lambda-microvms")

IMAGE_ARN = os.environ["IMAGE_ARN"]
# The image version new pool MicroVMs launch from. Empty means the latest, so a new build goes
# live on the next launch; pinning lets a build be checked first (review 2 finding L5).
IMAGE_VERSION = os.environ.get("IMAGE_VERSION", "")
EXEC_ROLE_ARN = os.environ["EXEC_ROLE_ARN"]
INGRESS_CONNECTOR_ARN = os.environ["INGRESS_CONNECTOR_ARN"]
MICROVM_LOG_GROUP = os.environ["MICROVM_LOG_GROUP"]
MAX_VMS = int(os.environ.get("MAX_VMS", "2"))
MIN_VMS = int(os.environ.get("MIN_VMS", "1"))
SCALE_AT = int(os.environ.get("SCALE_AT", "2"))
MAX_QUEUE = int(os.environ.get("MAX_QUEUE", "8"))
# Requests one API key may have in flight at once; 0 means no limit. Without it one caller can
# fill every MicroVM's queue and everyone else waits (review finding H2).
PER_KEY_INFLIGHT = int(os.environ.get("PER_KEY_INFLIGHT", "2"))
IDLE_SECONDS = int(os.environ.get("IDLE_SECONDS", "600"))
# Base MicroVMs can stay running longer than burst ones, so a quiet spell does not leave the
# next caller waiting on a resume or on memory paged back in from the snapshot.
BASE_IDLE_SECONDS = int(os.environ.get("BASE_IDLE_SECONDS", os.environ.get("IDLE_SECONDS", "600")))
BURST_SUSPENDED_SECONDS = int(os.environ.get("BURST_SUSPENDED_SECONDS", "1800"))

LIFETIME = 28800  # the MicroVM maximum, 8 hours
RETIRE_MARGIN = 1200  # no new requests in a MicroVM's last 20 minutes
DEATH_MARGIN = 60  # treat a MicroVM as gone a minute before Lambda terminates it
LEASE_SECONDS = 180  # longer than any request; an orphaned lease lapses after this
# Requests queue inside a MicroVM (about 1 s each, MAX_QUEUE deep), so a minute means it is stuck.
REQUEST_TIMEOUT = 60
COLD_START_TIMEOUT = 120
HEALTH_TIMEOUT = 10
# maintain() probes only MicroVMs that served a request this recently, so the probe itself
# never keeps an idle MicroVM from suspending.
PROBE_RECENT = 360
API_PORT = 8080
ROUTES = {("POST", "/v1/systemone"), ("GET", "/health")}
GONE = {"TERMINATING", "TERMINATED"}

_tokens: dict[str, tuple[str, float]] = {}  # microvm id -> (token, expires at)
_keys: dict[str, tuple[str, int | None, float]] = {}  # key hash -> (label, expires at, cached at)
KEY_CACHE_SECONDS = 300
_polled: dict[str, float] = {}  # microvm id -> last GetMicrovm for a pending MicroVM


class Busy(Exception):
    """Every MicroVM is at MAX_QUEUE and the pool cannot grow."""


class NoCapacity(Exception):
    """No MicroVM is available and none could be launched."""


class Gone(Exception):
    """The chosen MicroVM was terminated under us."""


def log(**fields: Any) -> None:
    print(json.dumps(fields, default=str))


def respond(status: int, payload: Any, headers: dict[str, str] | None = None) -> dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json", **(headers or {})},
        "body": json.dumps(payload),
    }


# ---------------------------------------------------------------- API keys


class Expired(Exception):
    """The API key is known but past its expires_at."""


def authenticate(headers: dict[str, str]) -> str | None:
    """The key's label, or None. Raises Expired for a key past its expires_at (review 2
    finding M13, SEC02-BP03). Positive lookups are cached for KEY_CACHE_SECONDS; each lookup
    that reaches DynamoDB also records last_used, so `mvm.py keys ls` shows idle keys."""
    key = headers.get("x-api-key", "")
    auth = headers.get("authorization", "")
    if not key and auth.lower().startswith("bearer "):
        key = auth[7:].strip()
    if not key:
        return None
    digest = hashlib.sha256(key.encode()).hexdigest()
    now = time.time()
    cached = _keys.get(digest)
    if not cached or now - cached[2] >= KEY_CACHE_SECONDS:
        item = TABLE.get_item(Key={"pk": "key", "sk": digest}).get("Item")
        if not item:
            _keys.pop(digest, None)
            return None
        expires = int(item["expires_at"]) if item.get("expires_at") is not None else None
        cached = _keys[digest] = (str(item["label"]), expires, now)
        if expires is None or now < expires:
            touch_key(digest, now)
    label, expires, _ = cached
    if expires is not None and now >= expires:
        raise Expired(label)
    return label


def touch_key(digest: str, now: float) -> None:
    """Record when a key was last used. At most once per KEY_CACHE_SECONDS per router instance."""
    try:
        TABLE.update_item(
            Key={"pk": "key", "sk": digest},
            UpdateExpression="SET last_used = :now",
            ConditionExpression="attribute_exists(pk)",  # never recreate a revoked key
            ExpressionAttributeValues={":now": int(now)},
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            log(event="touch-key-failed", error=str(exc))


# ---------------------------------------------------------------- per-key fairness


def claim_slot(caller: str, lease: str, now: float) -> bool:
    """Take one of the caller's PER_KEY_INFLIGHT slots, or False when all are in use.

    One item per key holds its leases (id -> expiry), so a slot whose request died with
    the router simply lapses. A version number makes concurrent claims exact.
    """
    if PER_KEY_INFLIGHT <= 0:
        return True
    for _ in range(5):
        item = TABLE.get_item(Key={"pk": "caller", "sk": caller}, ConsistentRead=True).get("Item") or {}
        leases = {k: int(v) for k, v in (item.get("leases") or {}).items() if int(v) > now}
        if len(leases) >= PER_KEY_INFLIGHT:
            return False
        leases[lease] = int(now) + LEASE_SECONDS
        version = int(item.get("version", 0))
        try:
            TABLE.put_item(
                Item={"pk": "caller", "sk": caller, "leases": leases, "version": version + 1},
                ConditionExpression="attribute_not_exists(pk) OR version = :v",
                ExpressionAttributeValues={":v": version},
            )
            return True
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    return False  # this key is racing itself hard: treat it as over its limit


def release_slot(caller: str, lease: str) -> None:
    if PER_KEY_INFLIGHT <= 0:
        return
    try:
        TABLE.update_item(
            Key={"pk": "caller", "sk": caller},
            UpdateExpression="REMOVE leases.#lease SET version = version + :one",
            ConditionExpression="attribute_exists(pk)",
            ExpressionAttributeNames={"#lease": lease},
            ExpressionAttributeValues={":one": 1},
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


# ---------------------------------------------------------------- pool state


def load_pool() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {"KeyConditionExpression": Key("pk").eq("pool"), "ConsistentRead": True}
    while True:
        page = TABLE.query(**kwargs)
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def in_flight(vm: dict[str, Any], now: float) -> int:
    return sum(1 for expires in (vm.get("leases") or {}).values() if int(expires) > now)


def is_dead(vm: dict[str, Any], now: float) -> bool:
    """Lambda has terminated it, or is about to: lifetime used up, or idle + suspended too long."""
    if now - int(vm["started_at"]) >= LIFETIME - DEATH_MARGIN:
        return True
    return now - int(vm["last_used"]) >= int(vm["dies_idle_after"]) - DEATH_MARGIN


def retiring(vm: dict[str, Any], now: float) -> bool:
    return now - int(vm["started_at"]) >= LIFETIME - RETIRE_MARGIN


def forget(vm: dict[str, Any], reason: str) -> None:
    TABLE.delete_item(Key={"pk": "pool", "sk": vm["sk"]})
    _tokens.pop(vm["sk"], None)
    if reason == "expired":
        # Usually already gone. If not (say it got traffic the router never saw), terminate it
        # so it stops holding the account's MicroVM memory quota.
        try:
            MVM.terminate_microvm(microvmIdentifier=vm["sk"])
        except (ClientError, BotoCoreError):
            pass
    log(event="forget", vm=vm["sk"], reason=reason)


def microvm_state(vm_id: str) -> str:
    try:
        return MVM.get_microvm(microvmIdentifier=vm_id)["state"]
    except MVM.exceptions.ResourceNotFoundException:
        return "TERMINATED"


def refresh_pending(vm: dict[str, Any]) -> str:
    """Poll a launching MicroVM; clear its pending flag once it serves traffic."""
    state = microvm_state(vm["sk"])
    if state in ("RUNNING", "SUSPENDING", "SUSPENDED"):
        try:
            TABLE.update_item(
                Key={"pk": "pool", "sk": vm["sk"]},
                UpdateExpression="SET pending = :f",
                ConditionExpression="attribute_exists(pk)",
                ExpressionAttributeValues={":f": False},
            )
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
        vm["pending"] = False
    return state


def take_launch_lock(now: float) -> str | None:
    """One launch at a time across router instances. Returns the owner id, or None if held.

    The lock covers only the gap between deciding to launch and writing the pending record
    (which then stops further launches); launch() releases it. It expires after 30 seconds
    in case a router dies in between."""
    owner = uuid.uuid4().hex
    try:
        TABLE.put_item(
            Item={"pk": "lock", "sk": "scale", "until": int(now) + 30, "owner": owner},
            ConditionExpression="attribute_not_exists(pk) OR #until < :now",
            ExpressionAttributeNames={"#until": "until"},
            ExpressionAttributeValues={":now": int(now)},
        )
        return owner
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return None
        raise


def release_launch_lock(owner: str) -> None:
    try:
        TABLE.delete_item(
            Key={"pk": "lock", "sk": "scale"},
            ConditionExpression="#owner = :owner",
            ExpressionAttributeNames={"#owner": "owner"},
            ExpressionAttributeValues={":owner": owner},
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


def launch_if(role: str, still_needed: Any) -> str:
    """Launch under the lock if `still_needed(live, now)` holds on a fresh read of the pool.

    Re-reading after taking the lock stops a second router that loaded the pool before the
    first one's launch from launching again. Returns "launched", "skipped" (lock held, or
    no longer needed), or "failed" (RunMicrovm refused, usually the memory quota)."""
    now = time.time()
    owner = take_launch_lock(now)
    if owner is None:
        return "skipped"
    try:
        live = live_pool(now)
        if len(live) >= MAX_VMS or not still_needed(live, now):
            return "skipped"
        return "launched" if _launch(role, now) else "failed"
    finally:
        release_launch_lock(owner)


def no_pending(live: list[dict[str, Any]], now: float) -> bool:
    return not any(vm.get("pending") for vm in live)


def none_usable(live: list[dict[str, Any]], now: float) -> bool:
    return not any(not retiring(vm, now) for vm in live)


def below_min(live: list[dict[str, Any]], now: float) -> bool:
    return sum(1 for vm in live if not retiring(vm, now)) < MIN_VMS


def _launch(role: str, now: float) -> dict[str, Any] | None:
    idle = BASE_IDLE_SECONDS if role == "base" else IDLE_SECONDS
    suspended = LIFETIME if role == "base" else BURST_SUSPENDED_SECONDS
    pin = {"imageVersion": IMAGE_VERSION} if IMAGE_VERSION else {}
    try:
        vm = MVM.run_microvm(
            imageIdentifier=IMAGE_ARN,
            **pin,
            executionRoleArn=EXEC_ROLE_ARN,
            ingressNetworkConnectors=[INGRESS_CONNECTOR_ARN],
            idlePolicy={
                "maxIdleDurationSeconds": idle,
                "suspendedDurationSeconds": suspended,
                "autoResumeEnabled": True,
            },
            maximumDurationInSeconds=LIFETIME,
            runHookPayload=f"pool:{role}",
            logging={"cloudWatch": {"logGroup": MICROVM_LOG_GROUP}},
        )
    except (ClientError, BotoCoreError) as exc:
        # ServiceQuotaExceededException: the account's MicroVM memory quota is used up.
        log(event="launch-failed", role=role, error=str(exc))
        return None
    record = {
        "pk": "pool",
        "sk": vm["microvmId"],
        "endpoint": vm["endpoint"],
        "role": role,
        "started_at": int(now),
        "last_used": int(now),
        "dies_idle_after": idle + suspended,
        "pending": True,
        "leases": {},
    }
    TABLE.put_item(Item=record)
    log(event="launch", vm=vm["microvmId"], role=role, image_version=vm.get("imageVersion"))
    return record


def live_pool(now: float) -> list[dict[str, Any]]:
    live = []
    for vm in load_pool():
        if is_dead(vm, now):
            forget(vm, "expired")
        else:
            live.append(vm)
    return live


def choose() -> tuple[dict[str, Any], int]:
    """The MicroVM for this request and how many requests it already has."""
    deadline = time.time() + COLD_START_TIMEOUT
    while time.time() < deadline:
        now = time.time()
        live = live_pool(now)
        usable = [vm for vm in live if not retiring(vm, now)]
        ready, pending = [], []
        for vm in usable:
            if vm.get("pending"):
                if now - _polled.get(vm["sk"], 0) >= 1:
                    _polled[vm["sk"]] = now
                    if refresh_pending(vm) in GONE:
                        forget(vm, "launch failed")
                        live.remove(vm)
                        continue
                if vm.get("pending"):
                    pending.append(vm)
                    continue
            ready.append(vm)

        if ready:
            loads = [in_flight(vm, now) for vm in ready]
            best = min(range(len(ready)), key=lambda i: (loads[i], int(ready[i]["started_at"])))
            if loads[best] >= SCALE_AT and not pending and len(live) < MAX_VMS:
                launch_if("burst", no_pending)  # this request still goes to the least busy MicroVM
            if loads[best] >= MAX_QUEUE:
                raise Busy()
            return ready[best], loads[best]

        # Nothing can serve yet: wait for a launch in progress, or start one.
        if not pending:
            if len(live) < MAX_VMS:
                if launch_if("base", none_usable) == "failed":
                    raise NoCapacity("could not launch a MicroVM (account quota?)")
            else:
                # The pool is full of MicroVMs in their last minutes: use one rather than refuse.
                ending = [vm for vm in live if retiring(vm, now) and not vm.get("pending")]
                if not ending:
                    raise NoCapacity("no MicroVM can take requests right now")
                vm = min(ending, key=lambda v: in_flight(v, now))
                return vm, in_flight(vm, now)
        time.sleep(0.5)
    raise NoCapacity("no MicroVM became ready in time")


def add_lease(vm: dict[str, Any], lease: str, now: float) -> bool:
    try:
        TABLE.update_item(
            Key={"pk": "pool", "sk": vm["sk"]},
            UpdateExpression="SET leases.#lease = :expires, last_used = :now",
            ConditionExpression="attribute_exists(pk)",
            ExpressionAttributeNames={"#lease": lease},
            ExpressionAttributeValues={":expires": int(now) + LEASE_SECONDS, ":now": int(now)},
        )
        return True
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return False
        raise


def drop_leases(vm_id: str, leases: list[str]) -> None:
    if not leases:
        return
    names = {f"#l{i}": lease for i, lease in enumerate(leases)}
    try:
        TABLE.update_item(
            Key={"pk": "pool", "sk": vm_id},
            UpdateExpression="REMOVE " + ", ".join(f"leases.{name}" for name in names),
            ConditionExpression="attribute_exists(pk)",
            ExpressionAttributeNames=names,
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


# ---------------------------------------------------------------- forwarding


def token_for(vm_id: str, fresh: bool = False) -> str:
    cached = _tokens.get(vm_id)
    if cached and not fresh and cached[1] - time.time() > 300:
        return cached[0]
    response = MVM.create_microvm_auth_token(
        microvmIdentifier=vm_id, expirationInMinutes=60, allowedPorts=[{"port": API_PORT}]
    )
    token = response["authToken"]["X-aws-proxy-auth"]
    _tokens[vm_id] = (token, time.time() + 3600)
    return token


def forward(vm: dict[str, Any], method: str, path: str, body: bytes) -> tuple[int, bytes]:
    for attempt in (1, 2):
        request = urllib.request.Request(
            f"https://{vm['endpoint']}{path}",
            data=body if method == "POST" else None,
            method=method,
            headers={
                "content-type": "application/json",
                "X-aws-proxy-auth": token_for(vm["sk"], fresh=attempt == 2),
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as exc:
            data = exc.read()
            if exc.code == 403 and attempt == 1:
                continue  # token expired or revoked: mint a fresh one
            if exc.code in (403, 404, 502) and microvm_state(vm["sk"]) in GONE:
                raise Gone() from exc
            return exc.code, data
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            if microvm_state(vm["sk"]) in GONE:
                raise Gone() from exc
            raise
    raise AssertionError("unreachable")


def healthy(vm: dict[str, Any]) -> bool:
    """GET /health straight to the MicroVM. A MicroVM can report RUNNING while its model API
    no longer answers (review finding M11); only a real request shows that."""
    for attempt in (1, 2):
        request = urllib.request.Request(
            f"https://{vm['endpoint']}/health",
            headers={"X-aws-proxy-auth": token_for(vm["sk"], fresh=attempt == 2)},
        )
        try:
            with urllib.request.urlopen(request, timeout=HEALTH_TIMEOUT) as response:
                return response.status == 200
        except urllib.error.HTTPError as exc:
            if exc.code == 403 and attempt == 1:
                continue
            return False
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            return False
    return False


def replace_unhealthy(vm: dict[str, Any], why: str) -> None:
    """Terminate a MicroVM that stopped answering and drop it; the pool launches a new one."""
    try:
        MVM.terminate_microvm(microvmIdentifier=vm["sk"])
    except (ClientError, BotoCoreError):
        pass
    log(event="unhealthy", vm=vm["sk"], why=why)
    forget(vm, "unhealthy")


def serve(method: str, path: str, body: bytes, caller: str) -> dict[str, Any]:
    started = time.time()
    for _ in range(3):
        try:
            vm, queued = choose()
        except Busy:
            log(event="request", caller=caller, status=429, ms=round((time.time() - started) * 1000))
            return respond(429, {"error": "all decider instances are busy; retry shortly"}, {"retry-after": "5"})
        except NoCapacity as exc:
            log(event="request", caller=caller, status=503, ms=round((time.time() - started) * 1000))
            return respond(503, {"error": str(exc)}, {"retry-after": "10"})
        lease = uuid.uuid4().hex
        if not add_lease(vm, lease, time.time()):
            continue  # its record vanished between choosing and leasing
        try:
            status, data = forward(vm, method, path, body)
        except Gone:
            forget(vm, "terminated")
            continue
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if healthy(vm):
                raise
            replace_unhealthy(vm, "request got no answer")
            if time.time() - started < REQUEST_TIMEOUT + 2 * HEALTH_TIMEOUT + 5:
                continue  # time left within the router's 180 s: retry on another or a new MicroVM
            log(event="request", caller=caller, vm=vm["sk"], queued=queued, status=503,
                ms=round((time.time() - started) * 1000))
            return respond(503, {"error": "a decider instance stopped answering and is being replaced; retry shortly"},
                           {"retry-after": "10"})
        finally:
            drop_leases(vm["sk"], [lease])
        if status == 502 and not healthy(vm):
            replace_unhealthy(vm, "request got 502")
            continue
        log(event="request", caller=caller, vm=vm["sk"], queued=queued, status=status,
            ms=round((time.time() - started) * 1000))
        return {
            "statusCode": status,
            "headers": {"content-type": "application/json", "x-decider-instance": vm["sk"]},
            "body": data.decode(),
        }
    return respond(503, {"error": "no decider instance available; retry shortly"}, {"retry-after": "10"})


# ---------------------------------------------------------------- maintenance


def maintain() -> dict[str, Any]:
    now = time.time()
    live = []
    for vm in live_pool(now):
        if vm.get("pending") and refresh_pending(vm) in GONE:
            forget(vm, "launch failed")
            continue
        drop_leases(vm["sk"], [k for k, exp in (vm.get("leases") or {}).items() if int(exp) <= now])
        live.append(vm)
    for vm in list(live):
        # Self-healing (M11): replace a recently used MicroVM that is RUNNING but does not answer.
        if vm.get("pending") or now - int(vm["last_used"]) > PROBE_RECENT:
            continue
        if microvm_state(vm["sk"]) == "RUNNING" and not healthy(vm):
            replace_unhealthy(vm, "health probe failed")
            live.remove(vm)
    usable = [vm for vm in live if not retiring(vm, now)]
    launched = None
    if len(usable) < MIN_VMS and len(live) < MAX_VMS:
        launched = launch_if("base", below_min)
    log(event="maintain", live=len(live), usable=len(usable), launched=launched)
    return {"live": len(live), "usable": len(usable)}


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    if event.get("maintain"):
        return maintain()
    http = event.get("requestContext", {}).get("http", {})
    method, path = http.get("method", "GET"), event.get("rawPath", "/")
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    try:
        caller = authenticate(headers)
    except Expired as exc:
        log(event="auth", result="expired", caller=str(exc), path=path)
        return respond(401, {"error": "this API key has expired", "hint": "ask the operator for a new key"})
    if caller is None:
        return respond(401, {"error": "missing or unknown API key", "hint": "send the header x-api-key: <key>"})
    if (method, path) not in ROUTES:
        return respond(404, {"error": f"no route {method} {path}", "routes": sorted(f"{m} {p}" for m, p in ROUTES)})
    body = event.get("body") or ""
    raw = base64.b64decode(body) if event.get("isBase64Encoded") else body.encode()
    slot = uuid.uuid4().hex
    if not claim_slot(caller, slot, time.time()):
        log(event="request", caller=caller, status=429, limit="per-key")
        return respond(
            429,
            {"error": f"this API key already has {PER_KEY_INFLIGHT} requests in flight; retry when one finishes"},
            {"retry-after": "2"},
        )
    try:
        return serve(method, path, raw, caller)
    except Exception:
        log(event="error", caller=caller, trace=traceback.format_exc())
        log(event="request", caller=caller, status=502)
        return respond(502, {"error": "the router could not reach a decider instance; retry shortly"})
    finally:
        release_slot(caller, slot)
