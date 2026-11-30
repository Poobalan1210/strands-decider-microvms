# Fixes applied after review 1 (review/before.md)

Every change comes from a finding in the first Well-Architected review, and each one was checked in the account after deploying.

| Finding | Change | Where | Verified |
|---|---|---|---|
| H4 (PERF02-BP03) | Serve the model in bf16 instead of fp32 | microvm/Dockerfile, microvm/app.py | 3 load tests before and after: review/baseline.txt, review/after.txt |
| M18 (COST) | Cost per 1k decisions estimated on every load test | scripts/mvm.py | Printed by `mvm.py loadtest` |
| H5 (REL09-BP01, REL09-BP03) | PITR plus DeletionPolicy and UpdateReplacePolicy Retain on the API key table | infra/router.yaml (PoolTable) | See below |
| H3 (OPS06-BP01, REL06-BP03, REL11-BP01) | SNS topic plus 7 CloudWatch alarms | infra/router.yaml (alarms section) | See below |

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
