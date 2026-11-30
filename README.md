# Strands Decider on AWS Lambda MicroVMs

**Website:** https://d3icqfxjp9q43w.cloudfront.net/ (the app, its docs and the full Well-Architected Review story)

A free, shared decision model for community builders (AWS User Group Madurai). You send a piece of text and a few typed questions, and you get calibrated answers back:

```
"Help! My payouts have been failing for 3 days!"
  → is_urgent: yes (0.86) · team: billing (0.67) · frustration: frustrated
```

The model is strands-decider-2B. It runs on a small pool of **AWS Lambda MicroVMs** (Graviton). A router Lambda behind one HTTPS URL sits in front of the pool.

This repository is our entry to the AWS Builder Center hackathon **"Let the Agent Review you"**. We ran the **Agent Toolkit Well-Architected Review skill** on the project, fixed what it found, and measured each fix before and after.

## What the review found, and what we changed

The review ran in Claude Code with the prompt *"Use the aws-well-architected-review skill from the Agent Toolkit to review this project"*. It read all 261 best-practice pages live and judged each one against this code, with file and line evidence. It found 0 Critical, 6 High, 18 Medium and 16 Low findings, and gave an overall maturity of 3 out of 5. The full report is in [`review/before.md`](review/before.md), and the per-best-practice evidence ledger is in [`review/ledger-before/`](review/ledger-before/).

| Finding | What was wrong | What we changed | Measured result |
|---|---|---|---|
| **H4** · PERF02-BP03 | The model was served in fp32 (about 9 GB) on a 4 GB MicroVM baseline, even though Graviton has native bf16 | We keep the checkpoint's bf16 weights ([`microvm/app.py`](microvm/app.py), [`Dockerfile`](microvm/Dockerfile)) | Memory **8.7 → 4.0 GB**, p50 **7.7 → 3.7 s**, p90 **9.5 → 5.1 s**, estimated cost per 1k decisions **$0.63 → $0.20**, answers unchanged (within 0.006) |
| **H2** · REL05-BP02 | One API key could fill every MicroVM's queue and starve everyone else | Each key may have only 2 requests in flight; a third gets a 429 ([`router/router.py`](router/router.py)) | Noisy-neighbour test: the quiet key's p50 went **5.0–5.3 s → 1.4 s**, and p90 went **7.7–68 s → 3.0 s** ([`review/fairness.txt`](review/fairness.txt)) |
| **H5** · REL09 | The API key table had no backup and no retain policy | PITR (35 days) plus `DeletionPolicy` and `UpdateReplacePolicy: Retain` ([`infra/router.yaml`](infra/router.yaml)) | A restore to a new table gave back **1/1 keys and 2/2 items**, with identical hashes |
| **H3** · OPS06 / REL11 | No alarms or notifications anywhere | An SNS topic with email, plus 7 CloudWatch alarms (5xx, exceptions, Lambda errors, throttles, failed launches, lost MicroVMs, slow p90) | The alarms fired on their own during a **real outage** |
| **M11** · REL07 / REL11 | Health was judged only by MicroVM state, and a MicroVM can show RUNNING while its model is dead | Router health probes plus self-healing replacement; the MicroVM now answers `/health` itself and returns 503 when the engine is stuck | A live outage was healed: the request that found the dead MicroVM was answered **200 in 13.6 s** |
| **M12**, **M18** | Failed launches were not monitored, and cost per decision was unknown | A launch-failed alarm; `loadtest` estimates cost per 1k decisions | Printed on every load test |

How each fix was checked, step by step: [`review/fixes.md`](review/fixes.md). Raw load-test output: [`review/baseline.txt`](review/baseline.txt) (fp32) and [`review/after.txt`](review/after.txt) (bf16).

**Review 2.** We ran the same skill again on 2026-11-30, after the fixes. It read all 261 pages again and 10 of 10 spot-checked pages matched. Across the six workload pillars (216 practices), High-risk gaps went from **9 to 1** and Implemented went from **44 to 56**. Cannot Determine went from 29 to 8, because more practices could be judged from evidence. High findings went from **6 to 1**. Pillar scores rose for Operational Excellence (2 → 3), Performance Efficiency (3 → 4) and Sustainability (3 → 4); overall maturity stayed at 3. The remaining High is the one we have not fixed yet: deploys still use a long-lived administrator IAM key. Report: [`review/after.md`](review/after.md); evidence ledger: [`aws-well-architected-review-ledger/`](aws-well-architected-review-ledger/).

**Caveats, stated up front:**
- The fp32 pool ran on Graviton3 and Graviton4; the bf16 pool ran on Graviton4 only, so part of the latency gain may come from the chip. The memory saving does not depend on the chip.
- Costs are estimates from public Lambda MicroVM pricing.
- The root cause of the MicroVM hangs is not yet known. The fix detects and replaces a hung MicroVM, and logs the stack of the stuck thread so the next hang shows where it is.

## Architecture

```
your app ──HTTPS + x-api-key──▶ Router Lambda (function URL)
                                  │  checks the key (SHA-256 in DynamoDB), per-key limit,
                                  │  picks the least busy MicroVM, health-checks and replaces
                                  ▼
                         Lambda MicroVM pool (Graviton, bf16 model in memory)
                         base VM (kept, suspends when idle) + burst VMs (on demand)
EventBridge (every 5 min) ─▶ maintain(): replace dead, retiring or unhealthy MicroVMs
CloudWatch alarms ─▶ SNS ─▶ email
```

- MicroVMs start from a snapshot taken after the model has loaded and warmed up, so a new MicroVM serves within seconds.
- Idle MicroVMs suspend, so no compute is billed while nobody is asking.
- Your text is processed in memory and never stored. Only status, timing and the key's label are logged.

## Use it

Ask for an API key, then:

```bash
curl -s "$DECIDER_URL/v1/systemone" -H "x-api-key: $DECIDER_API_KEY" -H "content-type: application/json" -d '{
  "state": "Help! My payouts have been failing for 3 days!",
  "questions": {
    "is_urgent": {"type": "noul", "instructions": "Does this convey urgency?"},
    "team": {"type": "choice", "instructions": "Which team should handle this?",
             "criteria": {"billing": null, "sales": null, "retail": null}}
  }
}'
```

A Python client is in [`client/decider_client.py`](client/decider_client.py). The website in [`web/`](web/) has docs, a playground and the full review story.

## Run your own

You need an AWS account with Lambda MicroVMs, Python 3.12+ and AWS credentials. No local Docker is needed, because Lambda builds the image.

```bash
python -m venv .venv && .venv/bin/pip install -r requirements.txt
python scripts/mvm.py deploy                        # S3, IAM roles, MicroVM image build (~16 min)
python scripts/mvm.py router --alert-email you@example.com
python scripts/mvm.py keys add my-app               # prints a new API key once
python scripts/mvm.py loadtest --key KEY            # p50/p90, memory, cost per 1k decisions
python scripts/mvm.py fairness                      # noisy-neighbour test (two keys)
python scripts/mvm.py site                          # website on S3 + CloudFront
```

## Tests and CI

```bash
python -m unittest discover router/tests     # self-healing and per-key limit (15 tests)
python -m unittest discover microvm/tests    # MicroVM /health and stuck detection (6 tests; needs fastapi, httpx)
```

GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs these tests, `cfn-lint` on both templates and the website build on every push. `python scripts/mvm.py site` publishes the website to a private S3 bucket behind CloudFront ([`infra/site.yaml`](infra/site.yaml)).

## Layout

| Path | What it is |
|---|---|
| `microvm/` | MicroVM image: the model server (`app.py`) and its `Dockerfile` |
| `router/` | Router Lambda: auth, per-key limit, load balancing, autoscaling, self-healing |
| `infra/router.yaml` | CloudFormation: router, URL, pool table, schedule, alarms |
| `infra/site.yaml` | CloudFormation: website bucket (private) and CloudFront |
| `scripts/mvm.py` | Deploy, keys, pool, load test, fairness test, cost estimate |
| `client/` | Small Python client |
| `web/` | Website: app docs and playground, plus the Well-Architected Review story |
| `review/` | Review report, measurements and verification notes |
