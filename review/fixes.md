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

# Fixes applied after review 2 (review/after.md), 2026-11-30

Finding IDs here are review 2's. Deployed with `python scripts/mvm.py router`; the stack reached UPDATE_COMPLETE after 59 s, with the alert email parameter unchanged.

| Finding | Change | Where | Verified |
|---|---|---|---|
| M7 (PERF01-BP01) | Targets: p90 <= 8,000 ms, cost <= $0.30 per 1k, success >= 99%; `loadtest` exits 1 on a miss | scripts/mvm.py | See below: the gate fails today on p90 |
| M13 (SEC02-BP03, SEC02-BP04) | `expires_at` (default 90 days), `last_used`, `keys rotate`, `keys expire`; the router answers 401 for an expired key | router/router.py, scripts/mvm.py, router/tests/test_api_keys.py | Live 401s, 7 offline tests |
| M5 (SEC05-BP02), partial | Pool MicroVMs launch with HTTP_INGRESS instead of ALL_INGRESS | scripts/mvm.py, infra/router.yaml | GetMicrovm on the new pool MicroVM |
| M8 (SEC10-BP03) | docs/playbooks.md; every AlarmDescription links its section | docs/playbooks.md, infra/router.yaml | DescribeAlarms: 7 of 7 |
| L3 (REL06) | 30-day retention on both log groups; 3 saved Logs Insights queries | infra/router.yaml, scripts/mvm.py | DescribeLogGroups, StartQuery |
| M6 (OPS01-BP02), partial | DecisionsServed, Rejected429 and RequestLatency metric filters, `strands-decider` dashboard, router X-Ray tracing | infra/router.yaml | GetMetricStatistics p50/p90 |
| M11 (SEC11-BP03, SEC06-BP01) | CI security job (pip-audit, bandit at High, gitleaks), Dependabot, certifi 2026.10.18 for the tooling | .github/workflows/ci.yml, .github/dependabot.yml, requirements.txt | Run locally before the push; see below |

## M13: key expiry, live
- A test key worked (`/health` 200), and `last_used` was written.
- Right after `keys expire`, the same warm router still answered 200. That is the router's 5-minute key cache, as designed; the offline test `test_cache_saves_reads_but_still_enforces_expiry` covers the cache lapsing.
- A second key, expired before its first use, got **401 "this API key has expired" on 3 of 3 calls**. Both test keys were revoked.
- The two real keys (`poobalan-app`, `fairness-quiet`) were left without an expiry. `keys ls` flags them; set one with `keys expire <label> --days 90`.

## M5: ingress, and why egress is unchanged
- GetMicrovm on the pool MicroVM launched after the deploy, `microvm-67521ede`: ingress `HTTP_INGRESS`, egress `INTERNET_EGRESS`.
- The Lambda MicroVMs networking page documents `HTTP_INGRESS`, `SHELL_INGRESS` and `NO_INGRESS`, and says shell access should not be attached in production. It documents no option that turns egress off: by default a MicroVM has public internet access, and the alternative is a VPC egress connector. Removing egress therefore needs a VPC with no internet route plus a network connector. That is not done yet.

## M7: the gate on the live endpoint
- `loadtest --clients 6 --requests 6`, the review 1 settings: 12/36 answered, **24 x 429**, exit 1. Since H2, one key may have only 2 requests in flight, so 6 clients on one key mostly get 429s. That is the limit working, not an outage.
- `loadtest --clients 2 --requests 12`: 24/24 answered, p50 2,437 ms, **p90 10,641 ms**, max 20,722 ms, $0.213 per 1k. Success and cost PASS, p90 FAIL, **exit 1**.
- That p90 is about twice the 5.1 s bf16 runs. The MicroVM was 5 minutes old. **Unverified:** a fresh MicroVM paging its weights in is the first suspect. Next, re-run on a MicroVM that has served traffic for a while and compare.

## A self-healing replacement during the checks (13:12 UTC)
- At 13:12:19, maintain() probed `microvm-e8703e09` (image 5.0). It had answered `/health` with 200 about a minute earlier. The probe failed (`event=unhealthy`, `why=health probe failed`), and the router launched `microvm-67521ede`.
- The `failed requests by caller` query shows **0 failed requests** in the hour. The `strands-decider-router-microvm-lost` alarm went to ALARM at 13:13:32 UTC.
- The MicroVM's own log stream has no lines after its 10:59:53 launch, the same blank pattern as the 09:23 outage. **Root cause unverified.**
- The alarm email is not delivered: the topic's only subscription is `PendingConfirmation`.

## M11: what the scanners found
- pip-audit, router/requirements.txt: no known vulnerabilities. requirements.txt (tooling): certifi 2026.7.22 had PYSEC-2026-4320, so it is bumped to 2026.10.18. It is now clean.
- pip-audit, microvm/requirements.txt plus torch 2.7.1: **20 known advisories**:
  - torch: fixes in 2.8 to 2.13;
  - filelock, setuptools, certifi, opentelemetry-api.
  These were fixed the same evening with image v6; see the next section. The CI step is now blocking.
- bandit: 0 High, 4 Medium, 5 Low. Two of the Medium are B310 `urlopen` calls in router/router.py on https URLs built from MicroVM endpoints.
- The canary from M6 is not built. A Synthetics canary on /health or /v1/systemone would resume a suspended MicroVM on every run, and each resume bills up to the 10-minute idle window. At 4 GB that is about $0.04 per probe, so about $30 a month at one probe an hour and about $60 a month every 30 minutes, before the Synthetics charge itself, against a budget of under $10.

## Image v6: MicroVM dependency advisories patched (2026-11-30)

- **Changes:**
  - torch 2.7.1 → **2.13.0** (+cpu, PyTorch CPU index; microvm/Dockerfile);
  - certifi 2026.7.22 → 2026.10.18;
  - filelock 3.32.3 → 4.2.1;
  - setuptools 78.1.0 → 84.1.0;
  - opentelemetry-api 1.45.1 → 1.45.2.
- **Why 2.13.0:** it is the smallest torch with no open advisory; 2.12.1 still has CVE-2025-3000.
- **Lock re-resolved:** with uv for aarch64-manylinux_2_28 / Python 3.12, keeping every other pin. Nothing else changed apart from PyPI torch's CUDA packages, which the CPU wheel does not need and which were left out.
- **pip-audit**, microvm/requirements.txt plus torch==2.13.0: **no known vulnerabilities**. The CI step is blocking and reads the torch version from the Dockerfile.
- **Local check, macOS** (same pins, torch 2.13.0): transformers 5.17, peft 0.21 and strands_decider import, and `SystemOneEngine._upcast_torso_for_cpu`, which the bf16 path overrides, still exists.
- **Build:** `mvm.py deploy` built version 6.0 in 997 s. Graviton3 and Graviton4 builds both passed the ready and validate hooks.
- **Answer check:** a test MicroVM on v6 (Graviton4, terminated afterwards) answered the README request against the live v5 pool's answers from the same evening.
  - Every probability was within **0.0009** of v5, and the team choice is the same: urgent 0.8574 vs 0.8566, billing 0.7782 vs 0.7787, frustration score 1.0354 vs 1.0349.
  - `/info`: torch 2.13.0+cpu, precision bf16, torso torch.bfloat16, RSS 3.84 GB.
  - Warm median: 1,604 ms for 3 questions.
- **Pool rolled:** `mvm.py stop` on the v5 pool MicroVM; the router launched `microvm-65b416d7` from v6.
- **Load test** (`--clients 2 --requests 12`): 24/24 answered, p50 4,359 ms, **p90 4,383 ms**, max 4,419 ms, **$0.377 per 1k**. Success and p90 PASS, cost FAIL, exit 1.
  - This MicroVM runs on **Graviton3** (Neoverse V1). The earlier v5 run was on Graviton4: p50 2,437 ms, $0.213 per 1k.
  - The bf16 baseline and the $0.30 target come from Graviton4-only runs. With no bf16 Graviton3 run on torch 2.7.1 to compare against, the chip and torch 2.13 cannot be told apart from this one run. **Unverified.**

## MicroVMs that stop answering: four replacements on 2026-11-30, cause unverified
| Time (UTC) | MicroVM | Image | How it was found |
|---|---|---|---|
| 09:23 | microvm-85c592e8 | 4.0 | 502s and timeouts (the outage above) |
| 10:22 and 11:00 | (microvm-lost alarm history) | 4.0 to 5.0 roll | alarm only |
| 13:12 | microvm-e8703e09 | 5.0 | maintain() probe failed about a minute after it answered /health |
| 13:23 | microvm-67521ede | 5.0 | a request got no answer for 60 s, 11 minutes after launch; answered on a new MicroVM in 67.7 s |

- In each case the MicroVM's own log stream has no lines after its launch warm-up. The v5 stuck-thread watchdog logged nothing, which suggests the whole process stops, not a single slow evaluation.
- Self-healing answered every affected request; the failed-requests query showed none.
- **Next check:** a MicroVM-side heartbeat log line every minute, to see whether the process stops or only its network path does. Then compare that with the MicroVM's state (RUNNING, SUSPENDING) at the time of each failure.

## Why MicroVMs stop answering: reproduced, fix built as image v7 (verification in progress)
- **Code:** in bf16 the checkpoint dtype already matches, so transformers 5.17 returns tensors still memory-mapped from the safetensors files (`_materialize_copy`: `tensor[...]` then `.to()` with the same dtype, so no copy). In fp32 the upstream upcast copied them as a side effect.
- **Reproduced on a v6 test MicroVM** (Graviton3, no other traffic):

  | Idle gap | RSS before the next request | First request (model time) | Second request |
  |---|---|---|---|
  | 60 s | 3.53 GB | 2.1 s | 1.9 s |
  | 180 s | 2.26 GB | 19.1 s | 2.0 s |
  | 300 s | 1.07 GB | 15.4 s | 1.8 s |

  RSS fell while idle and came back after one request. File-backed pages were dropped and then read back from the image disk. This fits every slow request and every "no answer" replacement on 2026-11-30.
- **Fix (microvm/app.py):** `DECIDER_ANON_WEIGHTS=1` (default) copies every parameter and buffer into anonymous memory once at load, in the same dtype. Instrumentation:
  - `/info` reports `rss_anon_gb`, `rss_file_gb` and `major_faults`;
  - a heartbeat log line every 60 s;
  - evaluations slower than 5 s are logged with their major faults.
  Tests are in microvm/tests/test_memory.py.
- **Image v7 built** (936 s, Graviton3 and Graviton4). The build log shows rss_anon reaching 3.95 GB during load.
- **Snapshot memory grew from 4.4–4.8 GB to 7.5 GB.** This is probably the safetensors page cache kept alongside the copies; dropping it (posix_fadvise DONTNEED on the files after the copy) is the next step. **Not done.**
- **Not yet verified:**
  - the idle-gap experiment on v7 (it was running when work stopped; output in the session scratchpad);
  - v7 answers against v6;
  - the pool roll. The pool still runs v6, but any new launch now uses v7.

### v7 idle-gap result (test MicroVM, Graviton3): the fix holds memory but does not remove all slow first requests
| Idle gap | rss_anon / rss_file | First request (model) | Major faults during it |
|---|---|---|---|
| 60 s | 4.62 / 0.03 GB | 2.9 s | +23 |
| 180 s | 4.61 / 0.00 GB | **15.4 s** | +399 |
| 300 s | 4.62 / 0.00 GB | 2.5 s (v6: 15.4 s) | +428 |

- The weights now stay resident. RSS holds at about 4.6 GB, where v6 fell to 1.07 GB, and the 300 s case went from 15.4 s to 2.5 s.
- The 180 s case was still slow with RSS unchanged. About 400 major faults (roughly 1.6 MB) cannot explain 15 s, so **a second cause remains, unverified**. Next check: whether the platform reclaims guest memory below the guest's view (host-side), or throttles CPU after idle. Compare `cpu_seconds` against wall time during a slow request, and repeat each gap several times.

### v7 and v8 on test MicroVMs (Graviton4), and the pool moved to v8
Repeated idle gaps of 90-300 s, first request after each gap. Columns: wall time, then process CPU seconds, major faults, steal and iowait during that request.

| Image | Slow first requests | Fast ones | CPU s per request | Answers vs v5 |
|---|---|---|---|---|
| v7 | 2 of 7 (8.2 s, 15.1 s) | 1.6-3.1 s | 11.6-11.9 (same when slow) | max diff 0.0009 |
| v8 | 1 of 7 (18.3 s) | 1.7-2.4 s | 11.6-11.8 (same when slow) | max diff 0.0009 |

- **Memory:** it held at 4.6 GB anonymous on both images, through every gap.
- **The one slow v8 request:**
  - iowait was **20.3 s**, against 0-1.1 s for the fast ones;
  - steal was **0.0 s** throughout;
  - major faults were 380, against 331-398 for the fast ones.

  So the remaining slowness is waiting on disk reads, not CPU work and not the host taking CPU time away. The page-in count was the same, but each read was slow. **Likely, unverified:** library pages (torch, Python), dropped while idle and read back from a slow snapshot disk.
- **v8 page-cache drop:** the build log shows "dropped 4.4 GB of weight files from the page cache: 0.87 -> 0.04 GB cached". The snapshot is still 7.3-7.4 GB (v6: 4.4-4.8 GB). It apparently counts every page touched during load, not just what is in use at the end.
- **Pool moved to v8:**
  - `mvm.py router --image-version 8.0`;
  - the suspended v6 pool MicroVM (no traffic for 4 h) was stopped;
  - the router launched `microvm-1270c7ae`. GetMicrovm: image 8.0, HTTP_INGRESS. /info: RSS 4.65 GB.
- **Load test** (`--clients 2 --requests 12`): 24/24, p50 3,379 ms, **p90 3,500 ms (PASS)**, max 36,883 ms (the first request after launch), **$0.353 per 1k (FAIL)**, exit 1.
- **Possible regression from torch 2.13, unverified:**
  - On Graviton4, single requests through the router took about 1.1-1.3 s on v5 (torch 2.7.1, router log 13:12-13:13);
  - v6-v8 (torch 2.13) show 1.5-1.7 s of model time.
  - These are different MicroVMs and runs, not a controlled A/B. **Next check:** v5 and v8 test MicroVMs on the same chip, with the same request.

**Correction (count of replacements on 2026-11-30):** the router log has 5 `event=unhealthy` replacements that day, not 3 or 4 as written above:
- 09:29:20 (request got 502)
- 10:12:20 (health probe failed)
- 10:21:14 (request got no answer)
- 13:12:19
- 13:23:01

An earlier query covered only the last 90 minutes. The 10:12 and 10:21 ones were on image 4.0, which was already bf16.
