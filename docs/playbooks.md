# Playbooks

Review 2 finding M8 (SEC10-BP03, OPS07-BP03, REL12-BP01). Every CloudWatch alarm in `infra/router.yaml` links to its section here. The alarm emails go to the `AlarmTopic` subscription (`mvm.py router --alert-email`).

Every playbook starts with the same three commands:

```bash
python scripts/mvm.py pool              # MicroVMs, their state, in-flight requests, last request
python scripts/mvm.py logs --minutes 30 # MicroVM build and runtime logs
python scripts/mvm.py keys ls           # keys, expiry, last used
```

The saved Logs Insights queries are in CloudWatch, under **Logs Insights, Saved queries, strands-decider**:
- `failed requests by caller`
- `pool events`
- `latency by caller`

The dashboard is **CloudWatch, Dashboards, strands-decider**.

Write a short note in `review/fixes.md` after any incident: what fired, the cause (confirmed or unverified), what you did, how long it took.

---

## 5xx

**Alarm:** `strands-decider-router-5xx`. Callers got 502 or 503 answers.

1. Run the `failed requests by caller` query for the alarm window. Is it one caller or everyone?
2. `mvm.py pool`: is a MicroVM `RUNNING` with requests in flight but no recent success?
   - The router replaces a MicroVM that fails its `/health` probe on the next request or within 5 minutes (`event=unhealthy` in `pool events`). Wait one maintain cycle.
   - If it is still failing, terminate it yourself: `python scripts/mvm.py stop <microvm-id>`. The pool launches a replacement.
3. 503 with "could not launch": go to [launch-failed](#launch-failed).
4. The alarm sends OK when a 5-minute window has no 5xx. Check that it arrives.

## exceptions

**Alarm:** `strands-decider-router-exceptions`. The router hit an unhandled exception.

1. Open the `failed requests by caller` query and read one `event=error` line whole: the `trace` field has the stack.
2. A DynamoDB or MicroVM API error (throttling, AccessDenied) points to IAM or quotas. A Python error points to the last router deploy: redeploy the previous commit with `git checkout <sha> -- router && python scripts/mvm.py router`.

## launch-failed

**Alarm:** `strands-decider-router-launch-failed`. RunMicrovm refused a launch, usually because of the account's MicroVM memory quota.

1. Read the `error` field of the `event=launch-failed` line in `pool events`.
2. `ServiceQuotaExceededException`: each MicroVM takes 4 GB. `python scripts/mvm.py ls` shows every MicroVM of the image, including ones launched with `mvm.py run` that are not in the pool. Stop strays with `mvm.py stop`.
3. Keep the quota at least (MaxVms + 1) x 4 GB, so a replacement can launch while the old MicroVM terminates.

## microvm-lost

**Alarm:** `strands-decider-router-microvm-lost`. A pool MicroVM was terminated under the router or failed its health probe, and the router replaced it.

1. One alarm, then OK: self-healing worked. Note the time and the `why` field of `event=unhealthy`.
2. Repeated alarms: the image itself may be bad. Check `mvm.py logs` for the MicroVM's own errors, then roll back the image (`mvm.py deploy` from the previous commit).

## lambda-errors

**Alarm:** `strands-decider-router-lambda-errors`. The router function itself failed (timeout, out of memory, crash before the handler answered).

1. Check `/aws/lambda/strands-decider-router` for `Task timed out` or `Runtime exited`.
2. Timeouts at 180 s mean a MicroVM held requests: see [5xx](#5xx).

## throttles

**Alarm:** `strands-decider-router-throttles`. Requests hit the router's reserved concurrency (20).

1. Run `latency by caller`: is one key sending most requests? That is a [flood](#flood).
2. If the traffic is real (a workshop), raise the limits for the event: `python scripts/mvm.py router --concurrency 40 --max-vms 3 --min-vms 2`. Check the MicroVM memory quota first.

## slow

**Alarm:** `strands-decider-router-slow`. Router p90 duration above 30 s for 10 minutes.

1. Dashboard: does request latency rise with in-flight requests (queueing), or alone (a slow MicroVM)?
2. Queueing: raise `--max-vms` for the event. A slow MicroVM: `mvm.py stop <id>`.
3. Re-run `python scripts/mvm.py loadtest` afterwards. It exits non-zero if it misses the p90 or cost targets.

## leaked-key

**No alarm.** Someone reports a key in a public repo or chat, or `latency by caller` shows a key used from an unexpected place.

1. `python scripts/mvm.py keys rotate <label> --grace-days 0` issues a new key and expires the old one now. Routers stop accepting it within 5 minutes (their key cache).
2. To cut it off at once: `python scripts/mvm.py keys revoke <label>`, then `keys add <label>`.
3. Send the new key to its owner privately. Check `latency by caller` for the leaked key's use until it stopped.

## flood

**No alarm of its own; it shows as [throttles](#throttles) or many 429s.** One caller or an unknown source floods the URL.

1. One key: the per-key limit (2 in flight) already caps it. To stop it, `keys revoke <label>`.
2. Unauthenticated traffic (401s) still costs router invocations but never reaches a MicroVM. If it keeps the router at its concurrency limit, lower `--concurrency` to protect the bill, and plan CloudFront plus AWS WAF in front of the URL (review 2 finding M4).
