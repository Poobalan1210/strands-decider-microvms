# Fixes applied after review 1 (review/before.md)

Every change comes from a finding in the first Well-Architected review, and each one was checked in the account after deploying.

| Finding | Change | Where | Verified |
|---|---|---|---|
| H4 (PERF02-BP03) | Serve the model in bf16 instead of fp32 | microvm/Dockerfile, microvm/app.py | 3 load tests before and after: review/baseline.txt, review/after.txt |
| M18 (COST) | Cost per 1k decisions estimated on every load test | scripts/mvm.py | Printed by `mvm.py loadtest` |
| H5 (REL09-BP01, REL09-BP03) | PITR plus DeletionPolicy and UpdateReplacePolicy Retain on the API key table | infra/router.yaml (PoolTable) | See below |
| H3 (OPS06-BP01, REL06-BP03, REL11-BP01) | SNS topic plus 7 CloudWatch alarms | infra/router.yaml (alarms section) | See below |
| M12 (REL01) | launch-failed alarm, which is part of H3 | infra/router.yaml | Filter test below |
| M11 (REL07-BP02, REL11-BP02) | Self-healing: replace a MicroVM that is RUNNING but does not answer | router/router.py, router/tests | Caught a real outage; see below |

## H5: API key table backup (2026-11-30)

- Deployed with `python scripts/mvm.py router`. The stack reached UPDATE_COMPLETE.
- `DescribeContinuousBackups` returned `PointInTimeRecoveryStatus: ENABLED` and `RecoveryPeriodInDays: 35`.
- In the live (processed) stack template, PoolTable has `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain`.
- **Restore test:** `RestoreTableToPointInTime` (latest restorable time) restored the table to a new table, `strands-decider-restore-test`, which reached ACTIVE.
  - API keys: 1 live and 1 restored, with identical key hashes and labels.
  - All items: 2 live and 2 restored.
  - The test table was deleted afterwards.
- RPO: any second in the last 35 days. `mvm.py destroy` now leaves the table in place and says so.

## H3: alarms and notifications (2026-11-30)

- Topic `AlarmTopic`, with an optional email subscription (`mvm.py router --alert-email` or `$DECIDER_ALERT_EMAIL`).
- The alarms notify on both ALARM and OK, so you also hear when the endpoint has healed:

| Alarm | Source |
|---|---|
| `-5xx` | metric filter on `event=request`, `status>=500` |
| `-exceptions` | metric filter on `event=error` |
| `-launch-failed` | metric filter on `event=launch-failed` (often the MicroVM memory quota) |
| `-microvm-lost` | metric filter on `event=forget`, `reason=terminated` |
| `-lambda-errors` | AWS/Lambda Errors |
| `-throttles` | AWS/Lambda Throttles |
| `-slow` | AWS/Lambda Duration p90 above 30 s for 10 minutes |

- **Filter test:** `TestMetricFilter` ran on six sample router log lines. Each pattern matched only its own line: 5xx matched the 502 request and not the 200 one, and microvm-lost matched `reason=terminated` and not `reason=expired`.
- **Notification test:** `SetAlarmState` forced `strands-decider-router-5xx` into ALARM. Its alarm history shows "Successfully executed action" on the SNS topic.
- This was a forced test, not a real 5xx. On its next evaluation the alarm went back to OK, which sends the "healed" notification.
- With no email subscribed yet, the message went to the topic but nobody received it. Add `--alert-email` to get emails.

## A real outage, two hours after the H3 deploy (2026-11-30, times in UTC)

The pool's only MicroVM, `microvm-85c592e8`, was RUNNING on image 4.0. `/info` answered with status `ready`, but the model API was dead: `/health` returned HTTP 502 in 3.6 s. This is the failure that review finding M11 predicted, and we had already seen it once during the bf16 load test.

- **09:23 and 09:25:** two load-test requests failed.
  - The first was a read timeout, which the router logged as `event=error`.
  - The second was a 502 after 4.5 s.
- **09:26:** the new alarms went to ALARM on their own:
  - `strands-decider-router-5xx` at 09:26:16
  - `strands-decider-router-exceptions` at 09:26:27
  - Nobody was emailed, because no email is subscribed to the topic yet.
- **09:28:** the M11 fix was deployed. It adds `healthy()`, which sends GET /health straight to the MicroVM, and `replace_unhealthy()`.
- **09:29:20:** the next request hit the dead MicroVM and got a 502. The router probed /health, which failed.
  - The router logged `event=unhealthy`, terminated the MicroVM, and launched `microvm-0a1dfaf5`.
  - **The same request then returned 200 in 13.6 s.** Three more requests followed at about 1.1 s each.
- `GetMicrovm` now shows the old MicroVM as TERMINATED and the new one as RUNNING.

**Before:** a dead MicroVM stayed in the pool and every request failed until its 8-hour lifetime ended, or until someone terminated it by hand (as during the bf16 test). Nobody was told.
**After:** the first request that meets a dead MicroVM replaces it and is still answered. maintain() also probes every MicroVM used in the last 6 minutes, every 5 minutes. Idle MicroVMs are not probed, so the probe never keeps them awake and billing.

### Two gaps the outage showed in the H3 alarms, and their fixes
1. When the router hit an exception, it returned 502 without a `request` log line, so only the exceptions alarm could see it.
   - The handler now also logs `event=request status=502`.
   - 429 and 503 answers are now logged too.
2. The `-microvm-lost` filter now also counts `reason=unhealthy` replacements.

### Tests
`python -m unittest discover router/tests` runs 8 offline tests:
- the health probe;
- maintain() replaces a dead MicroVM, and leaves idle or suspended ones unprobed;
- a quick 502 is retried on a new MicroVM;
- a slow but healthy MicroVM is not replaced.

### Root cause
**Unverified.** The MicroVM log stream has no lines after the 07:36 launch, and `/info` showed resident memory down to 1.6 GB from a 4.5 GB peak. That fits weights that were paged out during suspend, but it is not proof. The fix handles the symptom whatever the cause.

### Image v5 in-process health check, verified 2026-11-30
- The MicroVM now answers `/health` itself (microvm/app.py:287-296) instead of passing it to the upstream app, whose thread pool a hung evaluation can exhaust. It returns 503 `{"status": "stuck"}` when the engine has been busy for more than `STUCK_SECONDS` (60 s); a watchdog logs the stuck thread's stack.
- Live check through the router with a caller key: `GET /health` returned **200 `{"status": "ok", "model": "strands-decider-2B-qwen3.5-v1-2610"}` in 1.6 s**. The pool was rolled to image v5 before this check; that the live MicroVM is v5 is from the deploy, not from this response alone.
- The stuck path (503 after 60 s busy) is covered by `microvm/tests/test_health.py`, which passes in CI (run 46402088227). It has not been triggered live, because no hang has occurred since the deploy.
