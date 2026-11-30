#!/usr/bin/env python3
"""Build, host, and test Strands Decider on AWS Lambda MicroVMs.

Hosting (one shared URL, scales with load):

    python scripts/mvm.py deploy               # S3 bucket, IAM roles, MicroVM image build (waits)
    python scripts/mvm.py router               # router stack: URL, API keys, pool autoscaling
    python scripts/mvm.py keys add team-a      # prints a new API key once
    python scripts/mvm.py keys ls | keys revoke team-a
    python scripts/mvm.py pool                 # MicroVMs behind the URL, their state and load
    python scripts/mvm.py loadtest --key KEY   # concurrent requests through the URL

Single MicroVMs (debugging the image):

    python scripts/mvm.py run --test [--suspend] | test ID | token ID | stop ID
    python scripts/mvm.py ls | logs | destroy --yes

Region: --region, else AWS_REGION, else ap-south-1 (Mumbai).
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import io
import json
import os
import secrets
import statistics
import subprocess
import sys
import tempfile
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import boto3
from botocore.exceptions import ClientError

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "client"))
from decider_client import Decider, DeciderError  # noqa: E402

IMAGE_NAME = "strands-decider"
STACK_NAME = "strands-decider-router"
# IAM is global, so the role names carry the region: destroying one region's deployment
# must not delete roles another region still uses.
BUILD_ROLE_PREFIX = "strands-decider-microvm-build"
EXEC_ROLE_PREFIX = "strands-decider-microvm-exec"
DEFAULT_REGION = "ap-south-1"
POLICY_NAME = "strands-decider-microvm"
LOG_GROUP = f"/aws/lambda-microvms/{IMAGE_NAME}"
LOG_RETENTION_DAYS = 30  # review 2 finding L3: an incident is often noticed after a week
ARTIFACT_FILES = ["Dockerfile", "requirements.txt", "prefetch.py", "app.py"]
API_PORT = 8080
HOOK_PORT = 9001
# Baseline 4 GB / 2 vCPU, bursting to 16 GB / 8 vCPU. The fp32 model holds about 9 GB.
MEMORY_MIB = 4096
TAGS = {"project": "strands-decider-hackathon"}
# Graviton compute prices from the AWS price list (October 2026); us-east-1 and ap-south-1 match.
PRICE_VCPU_SECOND = 0.0000276944
PRICE_GB_SECOND = 0.0000036667
# Router Lambda (arm64, 256 MB in infra/router.yaml), ap-south-1 first price tier (price list, Nov 2026).
ROUTER_GB = 0.25
PRICE_LAMBDA_ARM_GB_SECOND = 0.0000133334
PRICE_LAMBDA_REQUEST = 0.0000002
# Service targets (review 2 finding M7, PERF01-BP01). Measured with bf16 on 2026-11-30: p90
# 5,109 ms and $0.202 per 1k decisions (median of 3 runs, review/after.txt). The targets leave
# headroom for chip mix and one slow resume; `loadtest` exits non-zero when a run misses one.
TARGET_P90_MS = 8000
TARGET_COST_PER_1K = 0.30
TARGET_SUCCESS = 0.99

HOOKS = {
    "port": HOOK_PORT,
    "microvmImageHooks": {
        "ready": "ENABLED",
        "readyTimeoutInSeconds": 1800,
        "validate": "ENABLED",
        "validateTimeoutInSeconds": 900,
    },
    "microvmHooks": {
        "run": "ENABLED",
        "runTimeoutInSeconds": 30,
        "resume": "DISABLED",
        "suspend": "DISABLED",
        "terminate": "DISABLED",
    },
}

TRUST_POLICY = {
    "Version": "2012-10-17",
    "Statement": [
        {
            "Effect": "Allow",
            "Principal": {"Service": "lambda.amazonaws.com"},
            "Action": ["sts:AssumeRole", "sts:TagSession"],
        }
    ],
}

README_REQUEST = {
    "state": "Help! My payouts have been failing for 3 days! ",
    "questions": {
        "is_urgent": Decider.noul("Does this convey urgency?"),
        "team": Decider.choice(
            "Which team should handle this?", {"billing": None, "sales": None, "retail": None}
        ),
        "frustration": Decider.score(
            "How frustrated is the writer?", ["calm", "frustrated", "depressed"]
        ),
    },
}


def long_request() -> dict[str, Any]:
    """About 1,500 tokens of state and four questions: closer to a real agent decision."""
    policy = (
        "Refund policy: purchases can be refunded within 30 days if the item is unused. "
        "Digital goods are refundable within 14 days unless downloaded. Shipping fees are "
        "refunded only when the item arrived damaged. Escalate to a supervisor when a "
        "customer reports more than two failed contacts. "
    )
    thread = "".join(
        f"[message {i}] Customer: I contacted you about order #{48210 + i} on day {i}. "
        f"The blender arrived with a cracked jar, I have photos, and nobody has replied. "
        f"Agent: Sorry to hear that, we will look into order #{48210 + i}. "
        for i in range(1, 13)
    )
    return {
        "state": policy + thread,
        "questions": {
            "refund": Decider.noul("Is the customer entitled to a refund of the shipping fee?"),
            "escalate": Decider.noul("Should this case be escalated to a supervisor?"),
            "team": Decider.choice(
                "Which team should own this case?",
                {
                    "billing": "payments, invoices, refunds",
                    "logistics": "shipping, damaged deliveries",
                    "sales": "pricing, quotes",
                },
            ),
            "frustration": Decider.score(
                "How frustrated is the customer?", ["calm", "annoyed", "frustrated", "furious"]
            ),
        },
    }


class Ctx:
    def __init__(self, region: str) -> None:
        self.region = region
        self.session = session = boto3.Session(region_name=region)
        self.account = session.client("sts").get_caller_identity()["Account"]
        self.mvm = session.client("lambda-microvms")
        self.iam = session.client("iam")
        self.s3 = session.client("s3")
        self.logs = session.client("logs")
        self.cfn = session.client("cloudformation")
        self.bucket = f"strands-decider-microvm-{self.account}-{region}"
        self.build_role = f"{BUILD_ROLE_PREFIX}-{region}"
        self.exec_role = f"{EXEC_ROLE_PREFIX}-{region}"
        self.base_image_arn = f"arn:aws:lambda:{region}:aws:microvm-image:al2023-1"
        self.all_ingress = (
            f"arn:aws:lambda:{region}:aws:network-connector:aws-network-connector:ALL_INGRESS"
        )
        # Pool MicroVMs need HTTP only (review 2 finding M5, SEC05-BP02): no shell ingress,
        # which the docs say not to attach in production. `mvm.py run` keeps ALL_INGRESS for debugging.
        self.http_ingress = (
            f"arn:aws:lambda:{region}:aws:network-connector:aws-network-connector:HTTP_INGRESS"
        )

    def role_arn(self, name: str) -> str:
        return f"arn:aws:iam::{self.account}:role/{name}"

    def log_group_arns(self) -> list[str]:
        arn = f"arn:aws:logs:{self.region}:{self.account}:log-group:{LOG_GROUP}"
        return [arn, f"{arn}:*"]

    def image_arn(self) -> str:
        # The API takes the image ARN; a bare name fails with "Invalid ARN format".
        return f"arn:aws:lambda:{self.region}:{self.account}:microvm-image:{IMAGE_NAME}"


def say(message: str) -> None:
    print(message, flush=True)


def error_code(exc: ClientError) -> str:
    return exc.response.get("Error", {}).get("Code", "")


def hourly_baseline_cost() -> float:
    gb = MEMORY_MIB / 1024
    return (gb / 2 * PRICE_VCPU_SECOND + gb * PRICE_GB_SECOND) * 3600


# ---------------------------------------------------------------- deploy


def ensure_bucket(ctx: Ctx) -> None:
    try:
        ctx.s3.head_bucket(Bucket=ctx.bucket)
        return
    except ClientError as exc:
        if error_code(exc) not in ("404", "NoSuchBucket", "NotFound"):
            raise
    say(f"creating bucket s3://{ctx.bucket}")
    kwargs: dict[str, Any] = {"Bucket": ctx.bucket}
    if ctx.region != "us-east-1":
        kwargs["CreateBucketConfiguration"] = {"LocationConstraint": ctx.region}
    ctx.s3.create_bucket(**kwargs)
    ctx.s3.put_public_access_block(
        Bucket=ctx.bucket,
        PublicAccessBlockConfiguration={
            "BlockPublicAcls": True,
            "IgnorePublicAcls": True,
            "BlockPublicPolicy": True,
            "RestrictPublicBuckets": True,
        },
    )


def logs_statement(ctx: Ctx) -> dict[str, Any]:
    return {
        "Sid": "WriteLogs",
        "Effect": "Allow",
        "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
        "Resource": ctx.log_group_arns(),
    }


def ensure_role(ctx: Ctx, name: str, statements: list[dict[str, Any]]) -> bool:
    """Create the role if needed and (re)write its inline policy. True if just created."""
    created = False
    try:
        ctx.iam.get_role(RoleName=name)
    except ClientError as exc:
        if error_code(exc) != "NoSuchEntity":
            raise
        say(f"creating IAM role {name}")
        ctx.iam.create_role(
            RoleName=name,
            AssumeRolePolicyDocument=json.dumps(TRUST_POLICY),
            Description="Strands Decider on Lambda MicroVMs",
            Tags=[{"Key": k, "Value": v} for k, v in TAGS.items()],
        )
        created = True
    ctx.iam.put_role_policy(
        RoleName=name,
        PolicyName=POLICY_NAME,
        PolicyDocument=json.dumps({"Version": "2012-10-17", "Statement": statements}),
    )
    return created


def ensure_log_group(ctx: Ctx) -> None:
    try:
        ctx.logs.create_log_group(logGroupName=LOG_GROUP)
    except ClientError as exc:
        if error_code(exc) != "ResourceAlreadyExistsException":
            raise
    ctx.logs.put_retention_policy(logGroupName=LOG_GROUP, retentionInDays=LOG_RETENTION_DAYS)


def build_artifact() -> tuple[bytes, str]:
    """A deterministic zip of microvm/, so an unchanged build reuses the uploaded object."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in ARTIFACT_FILES:
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            zf.writestr(info, (ROOT / "microvm" / name).read_bytes())
    data = buffer.getvalue()
    return data, hashlib.sha256(data).hexdigest()[:16]


def upload_artifact(ctx: Ctx) -> str:
    data, digest = build_artifact()
    key = f"artifacts/{digest}.zip"
    try:
        ctx.s3.head_object(Bucket=ctx.bucket, Key=key)
        say(f"artifact s3://{ctx.bucket}/{key} already uploaded")
    except ClientError as exc:
        if error_code(exc) not in ("404", "NotFound"):
            raise
        ctx.s3.put_object(Bucket=ctx.bucket, Key=key, Body=data)
        say(f"uploaded s3://{ctx.bucket}/{key} ({len(data)} bytes)")
    return f"s3://{ctx.bucket}/{key}"


def create_or_update_image(ctx: Ctx, artifact_uri: str) -> dict[str, Any]:
    config = {
        "baseImageArn": ctx.base_image_arn,
        "buildRoleArn": ctx.role_arn(ctx.build_role),
        "codeArtifact": {"uri": artifact_uri},
        "description": "strands-decider-2B-qwen3.5-v1-2610 on CPU, weights preloaded in the snapshot",
        "logging": {"cloudWatch": {"logGroup": LOG_GROUP}},
        "cpuConfigurations": [{"architecture": "ARM_64"}],
        "resources": [{"minimumMemoryInMiB": MEMORY_MIB}],
        "hooks": HOOKS,
    }
    try:
        ctx.mvm.get_microvm_image(imageIdentifier=ctx.image_arn())
        exists = True
    except ctx.mvm.exceptions.ResourceNotFoundException:
        exists = False
    for attempt in range(1, 7):
        try:
            if exists:
                say(f"updating image {IMAGE_NAME} (new version)")
                return ctx.mvm.update_microvm_image(imageIdentifier=ctx.image_arn(), **config)
            say(f"creating image {IMAGE_NAME}")
            return ctx.mvm.create_microvm_image(name=IMAGE_NAME, tags=TAGS, **config)
        except ClientError as exc:
            # A role created seconds ago may not be assumable yet.
            retryable = error_code(exc) in ("ValidationException", "AccessDeniedException")
            if retryable and "role" in str(exc).lower() and attempt < 6:
                say(f"  role not ready yet ({error_code(exc)}), retrying in 10 s")
                time.sleep(10)
                continue
            raise
    raise AssertionError("unreachable")


def describe_builds(ctx: Ctx, version: str) -> None:
    items = ctx.mvm.list_microvm_image_builds(imageIdentifier=ctx.image_arn(), imageVersion=version)
    for item in items.get("items", []):
        build = ctx.mvm.get_microvm_image_build(
            imageIdentifier=ctx.image_arn(), imageVersion=version, buildId=item["buildId"]
        )
        snap = build.get("snapshotBuild") or {}
        sizes = ", ".join(
            f"{label} {snap[key] / 1e9:.1f} GB"
            for key, label in (
                ("memorySnapshotSizeInBytes", "memory"),
                ("diskSnapshotSizeInBytes", "disk"),
                ("codeInstallSizeInBytes", "code"),
            )
            if snap.get(key)
        )
        reason = f" ({build['stateReason']})" if build.get("stateReason") else ""
        say(
            f"  build {build['buildId']}: {build['chipset']} gen {build['chipsetGeneration']} "
            f"{build['buildState']}{reason} {sizes}"
        )


def wait_for_build(ctx: Ctx, version: str, timeout_s: int = 3600) -> bool:
    started, last = time.time(), None
    while time.time() - started < timeout_s:
        v = ctx.mvm.get_microvm_image_version(imageIdentifier=ctx.image_arn(), imageVersion=version)
        state = (v["state"], v.get("stateReason"))
        if state != last:
            reason = f": {state[1]}" if state[1] else ""
            say(f"[{time.time() - started:6.0f}s] version {version} {state[0]}{reason}")
            last = state
        if v["state"] in ("SUCCESSFUL", "FAILED"):
            describe_builds(ctx, version)
            return v["state"] == "SUCCESSFUL"
        time.sleep(15)
    say(f"gave up waiting after {timeout_s} s; check `python scripts/mvm.py logs`")
    return False


def cmd_deploy(ctx: Ctx, args: argparse.Namespace) -> None:
    say(f"account {ctx.account}, region {ctx.region}")
    ensure_bucket(ctx)
    ensure_log_group(ctx)
    new_build = ensure_role(
        ctx,
        ctx.build_role,
        [
            {
                "Sid": "ReadArtifact",
                "Effect": "Allow",
                "Action": "s3:GetObject",
                "Resource": f"arn:aws:s3:::{ctx.bucket}/artifacts/*",
            },
            logs_statement(ctx),
        ],
    )
    new_exec = ensure_role(ctx, ctx.exec_role, [logs_statement(ctx)])
    uri = upload_artifact(ctx)
    if new_build or new_exec:
        say("waiting 15 s for the new IAM roles to propagate")
        time.sleep(15)
    image = create_or_update_image(ctx, uri)
    say(f"image {image['imageArn']} version {image['imageVersion']}: building")
    if args.no_wait:
        return
    if not wait_for_build(ctx, image["imageVersion"]):
        say("build failed; recent log lines:")
        print_logs(ctx, minutes=90, lines=60)
        sys.exit(1)
    say("image ready. Next: python scripts/mvm.py run --test")


# ---------------------------------------------------------------- run and access


def mint_token(ctx: Ctx, microvm_id: str, minutes: int = 60) -> str:
    response = ctx.mvm.create_microvm_auth_token(
        microvmIdentifier=microvm_id,
        expirationInMinutes=minutes,
        allowedPorts=[{"port": API_PORT}],
    )
    return response["authToken"]["X-aws-proxy-auth"]


def wait_state(ctx: Ctx, microvm_id: str, wanted: set[str], timeout_s: int = 600) -> dict[str, Any]:
    started = time.time()
    while True:
        vm = ctx.mvm.get_microvm(microvmIdentifier=microvm_id)
        if vm["state"] in wanted:
            return vm
        if vm["state"] in ("TERMINATING", "TERMINATED") and not wanted & {"TERMINATING", "TERMINATED"}:
            raise SystemExit(f"{microvm_id} is {vm['state']}: {vm.get('stateReason')}")
        if time.time() - started > timeout_s:
            raise SystemExit(f"{microvm_id} still {vm['state']} after {timeout_s} s")
        time.sleep(0.5)


def endpoint_url(vm: dict[str, Any]) -> str:
    endpoint = vm["endpoint"]
    return endpoint if endpoint.startswith("https://") else f"https://{endpoint}"


def print_access(ctx: Ctx, vm: dict[str, Any], minutes: int = 60) -> None:
    token = mint_token(ctx, vm["microvmId"], minutes)
    url = endpoint_url(vm)
    say(f"\nendpoint: {url}")
    say(f"token:    valid {minutes} min, port {API_PORT} only")
    say(f"\nexport DECIDER_URL='{url}'")
    say(f"export DECIDER_TOKEN='{token}'")
    say(
        "curl -s \"$DECIDER_URL/v1/systemone\" -H \"X-aws-proxy-auth: $DECIDER_TOKEN\" "
        "-H 'content-type: application/json' "
        "-d '{\"state\": \"My payouts keep failing!\", \"questions\": "
        "{\"urgent\": {\"type\": \"noul\", \"instructions\": \"Is this urgent?\"}}}'"
    )


def cmd_run(ctx: Ctx, args: argparse.Namespace) -> None:
    image_arn = ctx.image_arn()
    kwargs: dict[str, Any] = {
        "imageIdentifier": image_arn,
        "executionRoleArn": ctx.role_arn(ctx.exec_role),
        "ingressNetworkConnectors": [ctx.all_ingress],
        "idlePolicy": {
            "maxIdleDurationSeconds": int(args.idle_minutes * 60),
            "suspendedDurationSeconds": int(args.suspended_minutes * 60),
            "autoResumeEnabled": True,
        },
        "maximumDurationInSeconds": int(args.max_hours * 3600),
        "logging": {"cloudWatch": {"logGroup": LOG_GROUP}},
    }
    if args.name:
        kwargs["runHookPayload"] = args.name
    started = time.perf_counter()
    vm = ctx.mvm.run_microvm(**kwargs)
    say(f"launched {vm['microvmId']} ({vm['state']}) from {image_arn} v{vm['imageVersion']}")
    vm = wait_state(ctx, vm["microvmId"], {"RUNNING"})
    say(f"RUNNING after {time.perf_counter() - started:.1f} s (run-microvm call to RUNNING)")
    say(
        f"auto-suspends after {args.idle_minutes:g} min idle, terminates after "
        f"{args.suspended_minutes:g} min suspended or {args.max_hours:g} h total. "
        f"Baseline compute while running: ~${hourly_baseline_cost():.2f}/h plus bursts above it"
    )
    if args.test:
        run_tests(ctx, vm["microvmId"], suspend=args.suspend)
    print_access(ctx, vm)


def cmd_token(ctx: Ctx, args: argparse.Namespace) -> None:
    print_access(ctx, ctx.mvm.get_microvm(microvmIdentifier=args.microvm_id), args.minutes)


# ---------------------------------------------------------------- test


def summarize(label: str, samples: list[tuple[float, float]]) -> None:
    """Print round-trip time (what the caller waited) next to model time (server-side)."""
    rtt = [s[0] for s in samples]
    model = [s[1] for s in samples]
    if len(samples) == 1:
        say(f"  {label:<34} round trip {rtt[0]:7.0f} ms | model {model[0]:7.0f} ms")
    else:
        say(
            f"  {label:<34} round trip median {statistics.median(rtt):7.0f} ms "
            f"(min {min(rtt):.0f}, max {max(rtt):.0f}) | model median {statistics.median(model):7.0f} ms"
        )


def timed_ask(decider: Decider, request: dict[str, Any]) -> tuple[dict[str, Any], tuple[float, float]]:
    answers = decider.ask(request["state"], request["questions"])
    return answers, (decider.last_round_trip_ms or 0.0, decider.last_latency_ms or 0.0)


def show_answers(answers: dict[str, Any]) -> None:
    for name, a in answers.items():
        if a["type"] == "noul":
            say(f"    {name}: noul={a['noul']:.3f}")
        elif a["type"] == "choice":
            say(f"    {name}: {a['choice']} (confidence {a['confidence']:.3f})")
        else:
            say(f"    {name}: score={a['score']:.2f} (confidence {a['confidence']:.3f})")


def run_tests(ctx: Ctx, microvm_id: str, suspend: bool = False, repeats: int = 5) -> None:
    vm = ctx.mvm.get_microvm(microvmIdentifier=microvm_id)
    decider = Decider(endpoint_url(vm), token_provider=lambda: mint_token(ctx, microvm_id))
    say(f"\ntesting {microvm_id} ({vm['state']}) at {endpoint_url(vm)}")

    answers, first = timed_ask(decider, README_REQUEST)
    summarize("first request (3 questions)", [first])
    show_answers(answers)

    info = decider.request("GET", "/info")
    say(
        "  inside the MicroVM: "
        + ", ".join(
            f"{k}={info.get(k)}"
            for k in ("cpu", "cpu_features", "cpus", "torch_threads", "mem_total_gb", "load_seconds")
        )
    )

    warm = [timed_ask(decider, README_REQUEST)[1] for _ in range(repeats)]
    summarize(f"warm, 3 questions x{repeats}", warm)

    single = {"state": README_REQUEST["state"], "questions": {"urgent": README_REQUEST["questions"]["is_urgent"]}}
    summarize(f"warm, 1 question x{repeats}", [timed_ask(decider, single)[1] for _ in range(repeats)])

    long_answers, long_sample = timed_ask(decider, long_request())
    summarize("long state (~1.5k tokens, 4 questions)", [long_sample])
    show_answers(long_answers)

    started = time.perf_counter()
    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(lambda _: timed_ask(decider, README_REQUEST)[0], range(4)))
    same = all(r["team"]["choice"] == answers["team"]["choice"] for r in results)
    say(
        f"  4 concurrent requests: {time.perf_counter() - started:.1f} s wall "
        f"(serialised in the VM), answers consistent: {same}"
    )

    if suspend:
        started = time.perf_counter()
        ctx.mvm.suspend_microvm(microvmIdentifier=microvm_id)
        wait_state(ctx, microvm_id, {"SUSPENDED"})
        say(f"  suspended in {time.perf_counter() - started:.1f} s")
        _, resumed = timed_ask(decider, README_REQUEST)
        state = ctx.mvm.get_microvm(microvmIdentifier=microvm_id)["state"]
        summarize("first request after suspend", [resumed])
        say(f"  state after that request: {state}")
        warm = [timed_ask(decider, README_REQUEST)[1] for _ in range(3)]
        summarize("warm after resume x3", warm)


def cmd_test(ctx: Ctx, args: argparse.Namespace) -> None:
    run_tests(ctx, args.microvm_id, suspend=args.suspend, repeats=args.repeats)


# ---------------------------------------------------------------- housekeeping


def list_vms(ctx: Ctx, include_terminated: bool = False) -> list[dict[str, Any]]:
    vms: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {"imageIdentifier": ctx.image_arn()}
    while True:
        page = ctx.mvm.list_microvms(**kwargs)
        vms += [v for v in page["items"] if include_terminated or v["state"] != "TERMINATED"]
        if not page.get("nextToken"):
            return vms
        kwargs["nextToken"] = page["nextToken"]


def cmd_ls(ctx: Ctx, args: argparse.Namespace) -> None:
    try:
        image = ctx.mvm.get_microvm_image(imageIdentifier=ctx.image_arn())
    except ctx.mvm.exceptions.ResourceNotFoundException:
        say(f"no image {IMAGE_NAME} in {ctx.region}")
        return
    say(f"image {image['imageArn']}: {image['state']}, latest active v{image.get('latestActiveImageVersion')}")
    for vm in list_vms(ctx, args.all):
        say(f"  {vm['microvmId']}  {vm['state']:<11} v{vm['imageVersion']}  started {vm['startedAt']:%Y-%m-%d %H:%M}")


def print_logs(ctx: Ctx, minutes: int, lines: int) -> None:
    kwargs: dict[str, Any] = {
        "logGroupName": LOG_GROUP,
        "startTime": int((time.time() - minutes * 60) * 1000),
    }
    events: list[dict[str, Any]] = []
    try:
        for page in ctx.logs.get_paginator("filter_log_events").paginate(**kwargs):
            events += page["events"]
    except ctx.logs.exceptions.ResourceNotFoundException:
        say(f"no log group {LOG_GROUP}")
        return
    for event in sorted(events, key=lambda e: e["timestamp"])[-lines:]:
        stamp = time.strftime("%H:%M:%S", time.localtime(event["timestamp"] / 1000))
        say(f"{stamp} {event['logStreamName'][-24:]:>24} {event['message'].rstrip()}")


def cmd_logs(ctx: Ctx, args: argparse.Namespace) -> None:
    print_logs(ctx, args.minutes, args.lines)


def cmd_stop(ctx: Ctx, args: argparse.Namespace) -> None:
    ctx.mvm.terminate_microvm(microvmIdentifier=args.microvm_id)
    vm = wait_state(ctx, args.microvm_id, {"TERMINATED"}, timeout_s=300)
    say(f"{vm['microvmId']} {vm['state']}")


def cmd_destroy(ctx: Ctx, args: argparse.Namespace) -> None:
    plan = [
        f"delete stack {STACK_NAME} (router, URL, schedule, alarms); the pool table with the API keys is"
        " retained (DeletionPolicy Retain) and must be deleted by hand",
        f"terminate every MicroVM from image {IMAGE_NAME} and delete the image",
        f"delete IAM roles {ctx.build_role} and {ctx.exec_role}",
        f"empty and delete s3://{ctx.bucket}",
        f"delete log group {LOG_GROUP}",
    ]
    if not args.yes:
        say("would:\n  " + "\n  ".join(plan) + "\nre-run with --yes to do it")
        return
    # The stack goes first, so its schedule cannot launch MicroVMs while they are terminated.
    try:
        ctx.cfn.describe_stacks(StackName=STACK_NAME)
        say(f"deleting stack {STACK_NAME}")
        ctx.cfn.delete_stack(StackName=STACK_NAME)
        ctx.cfn.get_waiter("stack_delete_complete").wait(StackName=STACK_NAME)
    except ClientError as exc:
        if "does not exist" not in str(exc):
            raise
    try:
        for vm in list_vms(ctx):
            if vm["state"] not in ("TERMINATING", "TERMINATED"):
                say(f"terminating {vm['microvmId']}")
                ctx.mvm.terminate_microvm(microvmIdentifier=vm["microvmId"])
        for vm in list_vms(ctx):
            wait_state(ctx, vm["microvmId"], {"TERMINATED"}, timeout_s=300)
        ctx.mvm.delete_microvm_image(imageIdentifier=ctx.image_arn())
        say(f"deleting image {IMAGE_NAME}")
    except ctx.mvm.exceptions.ResourceNotFoundException:
        say(f"no image {IMAGE_NAME}")
    for role in (ctx.build_role, ctx.exec_role):
        try:
            ctx.iam.delete_role_policy(RoleName=role, PolicyName=POLICY_NAME)
            ctx.iam.delete_role(RoleName=role)
            say(f"deleted role {role}")
        except ClientError as exc:
            if error_code(exc) != "NoSuchEntity":
                raise
    try:
        objects = ctx.s3.list_objects_v2(Bucket=ctx.bucket).get("Contents", [])
        if objects:
            ctx.s3.delete_objects(
                Bucket=ctx.bucket, Delete={"Objects": [{"Key": o["Key"]} for o in objects]}
            )
        ctx.s3.delete_bucket(Bucket=ctx.bucket)
        say(f"deleted bucket {ctx.bucket}")
    except ClientError as exc:
        if error_code(exc) != "NoSuchBucket":
            raise
    try:
        ctx.logs.delete_log_group(logGroupName=LOG_GROUP)
        say(f"deleted log group {LOG_GROUP}")
    except ctx.logs.exceptions.ResourceNotFoundException:
        pass


# ---------------------------------------------------------------- shared URL (router stack)


def stack_outputs(ctx: Ctx) -> dict[str, str]:
    try:
        stack = ctx.cfn.describe_stacks(StackName=STACK_NAME)["Stacks"][0]
    except ClientError as exc:
        if "does not exist" in str(exc):
            raise SystemExit(f"no {STACK_NAME} stack in {ctx.region}; run `scripts/mvm.py router` first") from exc
        raise
    return {o["OutputKey"]: o["OutputValue"] for o in stack.get("Outputs", [])}


def pool_table(ctx: Ctx, outputs: dict[str, str] | None = None) -> Any:
    outputs = outputs or stack_outputs(ctx)
    return ctx.session.resource("dynamodb").Table(outputs["TableName"])


def query_all(table: Any, pk: str) -> list[dict[str, Any]]:
    from boto3.dynamodb.conditions import Key

    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {"KeyConditionExpression": Key("pk").eq(pk)}
    while True:
        page = table.query(**kwargs)
        items += page["Items"]
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def build_router_package() -> tuple[bytes, str]:
    """router.py plus a pinned boto3 (the runtime's own copy may predate Lambda MicroVMs)."""
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(
            [
                sys.executable, "-m", "pip", "install", "--quiet", "--disable-pip-version-check",
                "--target", tmp, "--no-compile", "--only-binary=:all:",
                "--platform", "manylinux2014_aarch64", "--implementation", "cp", "--python-version", "3.13",
                "-r", str(ROOT / "router" / "requirements.txt"),
            ],
            check=True,
        )
        (Path(tmp) / "router.py").write_bytes((ROOT / "router" / "router.py").read_bytes())
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as zf:
            for path in sorted(Path(tmp).rglob("*")):
                if path.is_file() and "__pycache__" not in path.parts:
                    info = zipfile.ZipInfo(path.relative_to(tmp).as_posix(), date_time=(2026, 1, 1, 0, 0, 0))
                    info.external_attr = 0o644 << 16
                    info.compress_type = zipfile.ZIP_DEFLATED
                    zf.writestr(info, path.read_bytes())
    data = buffer.getvalue()
    return data, hashlib.sha256(data).hexdigest()[:16]


def upload(ctx: Ctx, key: str, data: bytes) -> None:
    try:
        ctx.s3.head_object(Bucket=ctx.bucket, Key=key)
        say(f"s3://{ctx.bucket}/{key} already uploaded")
    except ClientError as exc:
        if error_code(exc) not in ("404", "NotFound"):
            raise
        ctx.s3.put_object(Bucket=ctx.bucket, Key=key, Body=data)
        say(f"uploaded s3://{ctx.bucket}/{key} ({len(data) / 1e6:.1f} MB)")


def wait_for_stack(ctx: Ctx, started: float, stack: str = STACK_NAME) -> None:
    seen: set[str] = set()
    while True:
        status = ctx.cfn.describe_stacks(StackName=stack)["Stacks"][0]["StackStatus"]
        for event in ctx.cfn.describe_stack_events(StackName=stack)["StackEvents"]:
            if event["EventId"] in seen or event["Timestamp"].timestamp() < started - 5:
                continue
            seen.add(event["EventId"])
            if "FAILED" in event["ResourceStatus"]:
                say(f"  {event['LogicalResourceId']}: {event['ResourceStatus']} {event.get('ResourceStatusReason', '')}")
        if status.endswith(("_COMPLETE", "_FAILED")):
            if status not in ("CREATE_COMPLETE", "UPDATE_COMPLETE"):
                raise SystemExit(f"stack {status}")
            say(f"stack {status} after {time.time() - started:.0f} s")
            return
        time.sleep(5)


def deploy_stack(ctx: Ctx, params: dict[str, Any]) -> dict[str, str]:
    request = {
        "StackName": STACK_NAME,
        "TemplateBody": (ROOT / "infra" / "router.yaml").read_text(),
        "Parameters": [{"ParameterKey": k, "ParameterValue": str(v)} for k, v in params.items()],
        "Capabilities": ["CAPABILITY_IAM"],
        "Tags": [{"Key": k, "Value": v} for k, v in TAGS.items()],
    }
    try:
        status = ctx.cfn.describe_stacks(StackName=STACK_NAME)["Stacks"][0]["StackStatus"]
    except ClientError as exc:
        if "does not exist" not in str(exc):
            raise
        status = None
    if status == "ROLLBACK_COMPLETE":  # a failed first create can only be deleted
        ctx.cfn.delete_stack(StackName=STACK_NAME)
        ctx.cfn.get_waiter("stack_delete_complete").wait(StackName=STACK_NAME)
        status = None
    started = time.time()
    if status is None:
        say(f"creating stack {STACK_NAME}")
        ctx.cfn.create_stack(**request)
    else:
        try:
            ctx.cfn.update_stack(**request)
            say(f"updating stack {STACK_NAME}")
        except ClientError as exc:
            if "No updates are to be performed" not in str(exc):
                raise
            say("stack already up to date")
            return stack_outputs(ctx)
    wait_for_stack(ctx, started)
    return stack_outputs(ctx)


def cmd_router(ctx: Ctx, args: argparse.Namespace) -> None:
    image = ctx.mvm.get_microvm_image(imageIdentifier=ctx.image_arn())
    if image["state"] not in ("CREATED", "UPDATED"):
        raise SystemExit(f"image {IMAGE_NAME} is {image['state']}; run `scripts/mvm.py deploy` first")
    ensure_log_group(ctx)  # keeps the MicroVM log group's retention in step with LOG_RETENTION_DAYS
    # Keep the current pin unless --image-version is given ("latest" removes it).
    image_version = args.image_version
    if image_version is None:
        with contextlib.suppress(ClientError, KeyError, IndexError):
            params = ctx.cfn.describe_stacks(StackName=STACK_NAME)["Stacks"][0].get("Parameters", [])
            image_version = next((p["ParameterValue"] for p in params if p["ParameterKey"] == "ImageVersion"), "")
    image_version = "" if image_version in (None, "latest") else image_version
    data, digest = build_router_package()
    key = f"router/{digest}.zip"
    upload(ctx, key, data)
    outputs = deploy_stack(
        ctx,
        {
            "ImageArn": ctx.image_arn(),
            "ExecutionRoleArn": ctx.role_arn(ctx.exec_role),
            "IngressConnectorArn": ctx.http_ingress,
            "MicrovmLogGroup": LOG_GROUP,
            "CodeBucket": ctx.bucket,
            "CodeKey": key,
            "MaxVms": args.max_vms,
            "MinVms": args.min_vms,
            "ScaleAt": args.scale_at,
            "MaxQueue": args.max_queue,
            "IdleSeconds": int(args.idle_minutes * 60),
            "BaseIdleSeconds": int(args.base_idle_minutes * 60),
            "BurstSuspendedSeconds": int(args.burst_suspended_minutes * 60),
            "RouterConcurrency": args.concurrency,
            "AlertEmail": args.alert_email,
            "PerKeyInflight": args.per_key_inflight,
            "ImageVersion": image_version,
        },
    )
    say(f"pool image version: {image_version or 'latest'}")
    say(f"\nURL: {outputs['Url']}")
    say("next: python scripts/mvm.py keys add <label>")


SITE_STACK = "strands-decider-site"
CONTENT_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
                 ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon"}


def cmd_site(ctx: Ctx, args: argparse.Namespace) -> None:
    """Build web/ and publish it to a private S3 bucket behind CloudFront (infra/site.yaml)."""
    dist = ROOT / "web" / "dist"
    if not args.no_build:
        subprocess.run(["npm", "--prefix", str(ROOT / "web"), "run", "build"], check=True)
    request = {"StackName": SITE_STACK, "TemplateBody": (ROOT / "infra" / "site.yaml").read_text(),
               "Tags": [{"Key": k, "Value": v} for k, v in TAGS.items()]}
    started = time.time()
    try:
        ctx.cfn.describe_stacks(StackName=SITE_STACK)
        try:
            ctx.cfn.update_stack(**request)
            say(f"updating stack {SITE_STACK}")
            wait_for_stack(ctx, started, SITE_STACK)
        except ClientError as exc:
            if "No updates are to be performed" not in str(exc):
                raise
    except ClientError as exc:
        if "does not exist" not in str(exc):
            raise
        say(f"creating stack {SITE_STACK} (CloudFront takes a few minutes)")
        ctx.cfn.create_stack(**request)
        wait_for_stack(ctx, started, SITE_STACK)
    stack = ctx.cfn.describe_stacks(StackName=SITE_STACK)["Stacks"][0]
    out = {o["OutputKey"]: o["OutputValue"] for o in stack["Outputs"]}
    files = [p for p in dist.rglob("*") if p.is_file()]
    for path in files:
        key = path.relative_to(dist).as_posix()
        cache = "no-cache" if key.endswith(".html") else "public, max-age=31536000, immutable"
        ctx.s3.put_object(Bucket=out["BucketName"], Key=key, Body=path.read_bytes(),
                          ContentType=CONTENT_TYPES.get(path.suffix, "application/octet-stream"), CacheControl=cache)
    boto3.client("cloudfront").create_invalidation(
        DistributionId=out["DistributionId"],
        InvalidationBatch={"Paths": {"Quantity": 1, "Items": ["/*"]}, "CallerReference": str(time.time())},
    )
    say(f"uploaded {len(files)} files; site: {out['SiteUrl']}")


def day(ts: Any) -> str:
    return time.strftime("%Y-%m-%d", time.localtime(int(ts))) if ts is not None else "-"


def new_key(table: Any, label: str, days: int) -> str:
    key = "sdk_" + secrets.token_urlsafe(24)
    now = int(time.time())
    item = {"pk": "key", "sk": hashlib.sha256(key.encode()).hexdigest(), "label": label, "created_at": now}
    if days > 0:
        item["expires_at"] = now + days * 86400
    table.put_item(Item=item)
    return key


def cmd_keys(ctx: Ctx, args: argparse.Namespace) -> None:
    """API keys (review 2 finding M13): keys expire after --days (default 90), the router
    records last_used, `rotate` issues a new key and lets the old one lapse after --grace-days."""
    table = pool_table(ctx)
    keys = query_all(table, "key")
    now = time.time()
    if args.action == "ls":
        say(f"  {'label':<28} {'created':<10}  {'expires':<10}  {'last used':<10}")
        for item in sorted(keys, key=lambda i: int(i["created_at"])):
            expires = item.get("expires_at")
            note = ""
            if expires is None:
                note = "  never expires: run `keys expire <label>`"
            elif int(expires) <= now:
                note = "  EXPIRED"
            elif int(expires) - now < 14 * 86400:
                note = "  expires within 14 days: run `keys rotate <label>`"
            say(f"  {item['label']:<28} {day(item['created_at']):<10}  {day(expires):<10}  "
                f"{day(item.get('last_used')):<10}{note}")
        say(f"{len(keys)} key(s)")
        return
    if not args.label:
        raise SystemExit(f"keys {args.action} needs a label")
    matching = [i for i in keys if i["label"] == args.label]
    if args.action == "revoke":
        for item in matching:
            table.delete_item(Key={"pk": "key", "sk": item["sk"]})
        say(f"revoked {len(matching)} key(s) labelled {args.label}; routers drop cached keys within 5 minutes")
        return
    if args.action == "expire":
        if not matching:
            raise SystemExit(f"no key labelled {args.label}")
        until = int(now) + args.days * 86400
        for item in matching:
            table.update_item(Key={"pk": "key", "sk": item["sk"]}, UpdateExpression="SET expires_at = :t",
                              ExpressionAttributeValues={":t": until})
        say(f"{len(matching)} key(s) labelled {args.label} now expire on {day(until)}")
        return
    if args.action == "rotate":
        if not matching:
            raise SystemExit(f"no key labelled {args.label}; use `keys add`")
        until = int(now) + args.grace_days * 86400
        for item in matching:
            if item.get("expires_at") is None or int(item["expires_at"]) > until:
                table.update_item(Key={"pk": "key", "sk": item["sk"]}, UpdateExpression="SET expires_at = :t",
                                  ExpressionAttributeValues={":t": until})
        key = new_key(table, args.label, args.days)
        say(f"new API key for {args.label} (shown once, only its hash is stored):\n{key}")
        say(f"the old key(s) keep working until {day(until)}")
        return
    if matching:
        raise SystemExit(f"a key labelled {args.label} exists; use `keys rotate` or revoke it first")
    key = new_key(table, args.label, args.days)
    expiry = f"expires {day(now + args.days * 86400)}" if args.days > 0 else "never expires"
    say(f"API key for {args.label}, {expiry} (shown once, only its hash is stored):\n{key}")


def age(seconds: float) -> str:
    seconds = int(seconds)
    return f"{seconds // 3600}h{seconds % 3600 // 60:02d}m" if seconds >= 3600 else f"{seconds // 60}m{seconds % 60:02d}s"


def cmd_pool(ctx: Ctx, args: argparse.Namespace) -> None:
    outputs = stack_outputs(ctx)
    vms = sorted(query_all(pool_table(ctx, outputs), "pool"), key=lambda v: int(v["started_at"]))
    say(f"URL: {outputs['Url']}")
    if not vms:
        say("  no MicroVMs yet: one launches on the next request, or within 5 minutes (MinVms)")
    now = time.time()
    for vm in vms:
        try:
            state = ctx.mvm.get_microvm(microvmIdentifier=vm["sk"])["state"]
        except ctx.mvm.exceptions.ResourceNotFoundException:
            state = "TERMINATED"
        busy = sum(1 for expires in (vm.get("leases") or {}).values() if int(expires) > now)
        say(
            f"  {vm['sk']}  {vm['role']:<5} {state:<10} in flight {busy}  "
            f"age {age(now - int(vm['started_at']))}  last request {age(now - int(vm['last_used']))} ago"
        )


def pool_info(ctx: Ctx) -> dict[str, dict[str, Any]]:
    """GET /info from every running pool MicroVM, straight to its endpoint (not via the router)."""
    out: dict[str, dict[str, Any]] = {}
    for item in query_all(pool_table(ctx, stack_outputs(ctx)), "pool"):
        vm_id = item["sk"]
        try:
            vm = ctx.mvm.get_microvm(microvmIdentifier=vm_id)
        except ctx.mvm.exceptions.ResourceNotFoundException:
            continue
        if vm["state"] != "RUNNING":
            continue
        try:
            decider = Decider(endpoint_url(vm), token_provider=lambda v=vm_id: mint_token(ctx, v))
            out[vm_id] = decider.request("GET", "/info")
        except DeciderError as exc:
            say(f"  /info failed on {vm_id}: {exc}")
    return out


def estimate_cost(before: dict[str, dict[str, Any]], after: dict[str, dict[str, Any]],
                  wall: float, requests: int, mean_rtt_s: float) -> dict[str, float]:
    """Estimated USD for one loadtest, from Lambda MicroVM baseline-plus-consumption billing.

    Baseline (MEMORY_MIB, 2 GB per vCPU) is billed while running; usage above it only while
    consumed. Each MicroVM counts as running for the whole test. Extra vCPU = process CPU
    seconds beyond the baseline vCPUs; extra memory = RSS above the baseline. A MicroVM that
    launched during the test has no starting CPU reading, so only its baseline and memory count.
    """
    gb = MEMORY_MIB / 1024
    vcpu = gb / 2
    baseline = extra_cpu = extra_mem = 0.0
    for vm_id, info in after.items():
        baseline += wall * (vcpu * PRICE_VCPU_SECOND + gb * PRICE_GB_SECOND)
        if vm_id in before and "cpu_seconds" in info:
            cpu = info["cpu_seconds"] - before[vm_id]["cpu_seconds"]
            extra_cpu += max(0.0, cpu - vcpu * wall) * PRICE_VCPU_SECOND
        extra_mem += max(0.0, info.get("rss_gb", 0.0) - gb) * wall * PRICE_GB_SECOND
    router = requests * (mean_rtt_s * ROUTER_GB * PRICE_LAMBDA_ARM_GB_SECOND + PRICE_LAMBDA_REQUEST)
    return {"baseline": baseline, "extra_cpu": extra_cpu, "extra_mem": extra_mem, "router": router,
            "total": baseline + extra_cpu + extra_mem + router}


def cmd_fairness(ctx: Ctx, args: argparse.Namespace) -> None:
    """Noisy neighbour test (review finding H2): one key floods the endpoint while a second,
    quiet key sends one request at a time. Reports what the quiet key experiences."""
    url = stack_outputs(ctx)["Url"]
    noisy = args.noisy_key or os.environ.get("DECIDER_API_KEY")
    quiet = args.quiet_key or os.environ.get("DECIDER_API_KEY_B")
    if not noisy or not quiet:
        raise SystemExit("pass --noisy-key and --quiet-key, or set DECIDER_API_KEY and DECIDER_API_KEY_B")
    state, questions = README_REQUEST["state"], README_REQUEST["questions"]
    Decider(url, api_key=quiet).ask(state, questions)  # wake the pool first
    say(f"{args.noisy_clients} noisy clients on key A for {args.seconds} s; key B sends one request at a time")
    stop = time.time() + args.seconds

    def noisy_client(_: int) -> list[int]:
        decider, out = Decider(url, api_key=noisy), []
        while time.time() < stop:
            try:
                decider.ask(state, questions)
                out.append(200)
            except DeciderError as exc:
                out.append(exc.status or 0)
                if exc.status == 429:
                    time.sleep(0.5)
        return out

    def quiet_client() -> list[tuple[float | None, int]]:
        decider, out = Decider(url, api_key=quiet), []
        time.sleep(3)  # let the noisy clients fill the queues first
        while time.time() < stop:
            try:
                decider.ask(state, questions)
                out.append((decider.last_round_trip_ms, 200))
            except DeciderError as exc:
                out.append((None, exc.status or 0))
            time.sleep(1)
        return out

    with ThreadPoolExecutor(args.noisy_clients + 1) as pool:
        noisy_runs = [pool.submit(noisy_client, i) for i in range(args.noisy_clients)]
        quiet_run = pool.submit(quiet_client)
        noisy_codes = [code for f in noisy_runs for code in f.result()]
        quiet_results = quiet_run.result()

    def counts(codes: list[int]) -> dict[int, int]:
        return {c: codes.count(c) for c in sorted(set(codes))}

    say(f"  key A (noisy): {len(noisy_codes)} requests, status counts {counts(noisy_codes)}")
    rtt = sorted(r for r, code in quiet_results if code == 200 and r is not None)
    say(f"  key B (quiet): {len(quiet_results)} requests, status counts {counts([c for _, c in quiet_results])}")
    if rtt:
        say(f"  key B round trip p50 {rtt[len(rtt) // 2]:.0f} ms, p90 {rtt[int(len(rtt) * 0.9)]:.0f} ms, max {rtt[-1]:.0f} ms")


def cmd_loadtest(ctx: Ctx, args: argparse.Namespace) -> None:
    url = stack_outputs(ctx)["Url"]
    key = args.key or os.environ.get("DECIDER_API_KEY")
    if not key:
        raise SystemExit("pass --key or set DECIDER_API_KEY")
    state, questions = README_REQUEST["state"], README_REQUEST["questions"]

    probe = Decider(url, api_key=key)
    probe.ask(state, questions)
    say(f"warm-up request: {probe.last_round_trip_ms:.0f} ms via {probe.last_headers.get('x-decider-instance')}")

    before = pool_info(ctx)
    say(f"{args.clients} clients x {args.requests} requests, each 3 questions")
    started = time.time()

    def client(_: int) -> list[tuple[float, float | None, str | None, int]]:
        decider, out = Decider(url, api_key=key), []
        for _ in range(args.requests):
            sent = time.time() - started
            try:
                decider.ask(state, questions)
                out.append((sent, decider.last_round_trip_ms, decider.last_headers.get("x-decider-instance"), 200))
            except DeciderError as exc:
                out.append((sent, None, None, exc.status or 0))
        return out

    with ThreadPoolExecutor(args.clients) as pool:
        results = [r for batch in pool.map(client, range(args.clients)) for r in batch]
    wall = time.time() - started
    ok = [r for r in results if r[3] == 200]
    statuses = {code: sum(1 for r in results if r[3] == code) for code in sorted({r[3] for r in results})}
    say(f"  {len(ok)}/{len(results)} answered in {wall:.1f} s, status counts {statuses}")
    if ok:
        rtt = sorted(r[1] for r in ok if r[1] is not None)
        say(f"  round trip p50 {rtt[len(rtt) // 2]:.0f} ms, p90 {rtt[int(len(rtt) * 0.9)]:.0f} ms, max {rtt[-1]:.0f} ms")
    for instance in sorted({r[2] for r in ok}, key=lambda i: min(r[0] for r in ok if r[2] == i)):
        served = [r for r in ok if r[2] == instance]
        say(f"  {instance}: {len(served)} requests, first one sent at +{min(r[0] for r in served):.1f} s")
    after = pool_info(ctx)
    for vm_id, info in after.items():
        say(
            f"  {vm_id}: precision {info.get('precision', 'fp32')} torso {info.get('torso_dtype', '?')} "
            f"rss {info.get('rss_gb', '?')} GB, cpu {info.get('cpu')}, threads {info.get('torch_threads')}"
            + ("" if vm_id in before else " (launched during the test)")
        )
    if ok:
        rtts = [r[1] for r in ok if r[1] is not None]
        cost = estimate_cost(before, after, wall, len(results), sum(rtts) / len(rtts) / 1000)
        per_1k = cost["total"] / len(ok) * 1000
        say(
            f"  estimated cost ${cost['total']:.6f} (MicroVM baseline {cost['baseline']:.6f}, "
            f"above-baseline vCPU {cost['extra_cpu']:.6f}, above-baseline memory {cost['extra_mem']:.6f}, "
            f"router {cost['router']:.6f})"
        )
        say(f"  estimated cost per 1k decisions: ${per_1k:.4f}  ({len(ok)} decisions, {wall:.1f} s wall)")
    cmd_pool(ctx, args)

    # Targets (M7): a run that misses one fails, so a regression cannot pass unnoticed.
    rtt = sorted(r[1] for r in ok if r[1] is not None)
    checks = [
        ("success rate", len(ok) / len(results), f">= {args.target_success:.0%}",
         len(ok) / len(results) >= args.target_success, f"{len(ok) / len(results):.1%}"),
    ]
    if rtt:
        p90 = rtt[int(len(rtt) * 0.9)]
        checks.append(("p90 round trip", p90, f"<= {args.target_p90_ms:,} ms", p90 <= args.target_p90_ms, f"{p90:,.0f} ms"))
        checks.append(("cost per 1k decisions", per_1k, f"<= ${args.target_cost:.2f}", per_1k <= args.target_cost,
                       f"${per_1k:.3f}"))
    say("targets:")
    for name, _, target, passed, shown in checks:
        say(f"  {'PASS' if passed else 'FAIL'}  {name} {shown} (target {target})")
    if not all(c[3] for c in checks):
        raise SystemExit(1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--region", default=os.environ.get("AWS_REGION", DEFAULT_REGION))
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("deploy", help="create or update the MicroVM image and wait for the build")
    p.add_argument("--no-wait", action="store_true")
    p.set_defaults(func=cmd_deploy)

    p = sub.add_parser("router", help="deploy or update the shared URL (router, API keys, autoscaling)")
    p.add_argument("--max-vms", type=int, default=2, help="pool ceiling; each MicroVM takes 4 GB of the memory quota")
    p.add_argument("--min-vms", type=int, default=1, help="kept alive (mostly suspended) so requests rarely wait for a launch")
    p.add_argument("--scale-at", type=int, default=2, help="launch another MicroVM when every one has this many requests")
    p.add_argument("--max-queue", type=int, default=8, help="answer 429 past this many requests per MicroVM at full pool")
    p.add_argument("--idle-minutes", type=float, default=10, help="suspend a burst MicroVM after this long without requests")
    p.add_argument("--base-idle-minutes", type=float, default=10,
                   help="the same for base MicroVMs; up to 480 keeps one warm through event hours")
    p.add_argument("--burst-suspended-minutes", type=float, default=30, help="terminate burst MicroVMs after this long suspended")
    p.add_argument("--concurrency", type=int, default=20, help="router reserved concurrency (simultaneous requests)")
    p.add_argument("--image-version", help="pin pool MicroVMs to this image version (e.g. 6.0); "
                   "'latest' unpins; default keeps the current pin")
    p.add_argument("--per-key-inflight", type=int, default=2,
                   help="requests one API key may have in flight at once; 0 for no limit")
    p.add_argument("--alert-email", default=os.environ.get("DECIDER_ALERT_EMAIL", ""),
                   help="email subscribed to the alarm topic (default: $DECIDER_ALERT_EMAIL; empty for none)")
    p.set_defaults(func=cmd_router)

    p = sub.add_parser("keys", help="manage API keys for the shared URL")
    p.add_argument("action", choices=["add", "ls", "revoke", "rotate", "expire"])
    p.add_argument("label", nargs="?")
    p.add_argument("--days", type=int, default=90,
                   help="add/rotate: the key expires after this many days (0: never); expire: from today")
    p.add_argument("--grace-days", type=int, default=7, help="rotate: how long the old key keeps working")
    p.set_defaults(func=cmd_keys)

    p = sub.add_parser("pool", help="MicroVMs behind the shared URL")
    p.set_defaults(func=cmd_pool)

    p = sub.add_parser("site", help="publish the website (web/) to S3 + CloudFront")
    p.add_argument("--no-build", action="store_true", help="upload web/dist as it is")
    p.set_defaults(func=cmd_site)

    p = sub.add_parser("fairness", help="noisy neighbour test: does one key starve another?")
    p.add_argument("--noisy-key", help="flooding key (default: $DECIDER_API_KEY)")
    p.add_argument("--quiet-key", help="key sending one request at a time (default: $DECIDER_API_KEY_B)")
    p.add_argument("--noisy-clients", type=int, default=8)
    p.add_argument("--seconds", type=int, default=60)
    p.set_defaults(func=cmd_fairness)

    p = sub.add_parser("loadtest", help="concurrent requests through the shared URL")
    p.add_argument("--key", help="API key (default: $DECIDER_API_KEY)")
    p.add_argument("--clients", type=int, default=6)
    p.add_argument("--requests", type=int, default=6, help="requests per client")
    p.add_argument("--target-p90-ms", type=int, default=TARGET_P90_MS, help="fail when p90 round trip is above this")
    p.add_argument("--target-cost", type=float, default=TARGET_COST_PER_1K,
                   help="fail when estimated USD per 1k decisions is above this")
    p.add_argument("--target-success", type=float, default=TARGET_SUCCESS,
                   help="fail when fewer than this share of requests get a 200")
    p.set_defaults(func=cmd_loadtest)

    p = sub.add_parser("run", help="launch a MicroVM and print its endpoint and a token")
    p.add_argument("--name", help="label passed to the /run hook (a team name, for example)")
    p.add_argument("--idle-minutes", type=float, default=15, help="suspend after this long without traffic")
    p.add_argument("--suspended-minutes", type=float, default=60, help="terminate after this long suspended")
    p.add_argument("--max-hours", type=float, default=2, help="hard lifetime cap, at most 8")
    p.add_argument("--test", action="store_true", help="run the endpoint tests right after launch")
    p.add_argument("--suspend", action="store_true", help="with --test, also measure suspend and resume")
    p.set_defaults(func=cmd_run)

    p = sub.add_parser("test", help="answers and latency through a MicroVM endpoint")
    p.add_argument("microvm_id")
    p.add_argument("--repeats", type=int, default=5)
    p.add_argument("--suspend", action="store_true", help="also measure suspend and auto-resume")
    p.set_defaults(func=cmd_test)

    p = sub.add_parser("token", help="mint a fresh token for a MicroVM")
    p.add_argument("microvm_id")
    p.add_argument("--minutes", type=int, default=60)
    p.set_defaults(func=cmd_token)

    p = sub.add_parser("ls", help="show the image and its MicroVMs")
    p.add_argument("--all", action="store_true", help="include terminated MicroVMs")
    p.set_defaults(func=cmd_ls)

    p = sub.add_parser("logs", help="recent build and runtime logs")
    p.add_argument("--minutes", type=int, default=60)
    p.add_argument("--lines", type=int, default=100)
    p.set_defaults(func=cmd_logs)

    p = sub.add_parser("stop", help="terminate a MicroVM")
    p.add_argument("microvm_id")
    p.set_defaults(func=cmd_stop)

    p = sub.add_parser("destroy", help="remove everything deploy created")
    p.add_argument("--yes", action="store_true")
    p.set_defaults(func=cmd_destroy)

    args = parser.parse_args()
    args.func(Ctx(args.region), args)


if __name__ == "__main__":
    main()
