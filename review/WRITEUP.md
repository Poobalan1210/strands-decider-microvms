# The review said my model was too big. It was also right about the outage I didn't know I had.

**Strands Decider on AWS Lambda MicroVMs, reviewed by the Agent Toolkit Well-Architected Review skill**

Code: https://github.com/Poobalan1210/strands-decider-microvms · Website: https://d3icqfxjp9q43w.cloudfront.net/

## What I built

Strands Decider is a free, shared decision model for the builders in my community, AWS User Group Madurai. Your app sends a piece of text, such as a support message, a review or a form answer, along with typed questions. It gets back calibrated answers:

```
"Help! My payouts have been failing for 3 days!"
  → is_urgent: yes (0.86) · team: billing (0.67) · frustration: frustrated
```

Hosting a 2B-parameter model is the part most community builders cannot do, so I host it once for everyone:

- One HTTPS URL with API keys.
- A router Lambda that checks the key and picks a MicroVM.
- A small pool of **AWS Lambda MicroVMs** on Graviton. Each one starts from a snapshot with the model already loaded, and suspends when idle.

I built it in a weekend, and it worked. I thought it was solid.

## Running the skill

In Claude Code I used this prompt: *"Use the aws-well-architected-review skill from the Agent Toolkit to review this project (infra/router.yaml, router/, microvm/, scripts/mvm.py)"*. I ran it in full mode.

The skill pulled the live framework index and **read all 261 best-practice pages**. That covers the six pillars plus Cloud Foundations. It judged each page against my code with file and line evidence, and wrote a ledger with one row per best practice. Each row has verbatim opening and closing quotes as proof the page was read. A spot-check re-read 10 of the 10 sampled pages and every row matched.

**Result:** 0 Critical, 6 High, 18 Medium, 16 Low. Maturity 3 of 5. The summary gave credit first: *"The design is sound: serverless, self-healing, pay-per-use … The operating layer is missing."*

## The recommendation I chose: H4, "the model runs in fp32 on a 4 GB baseline; bf16 unused" (PERF02-BP03)

Most of the High findings were things I expected, such as alarms and backups. **H4 was the one I did not see coming.**

- My model loads with no dtype, so it runs in fp32 and takes about **9 GB**.
- A Lambda MicroVM's baseline is 4 GB. Memory above the baseline is billed separately while in use, and the MicroVM has to burst for every request.
- The review noticed that my own `/info` endpoint already reported **bf16 support on the Graviton host**, and that the checkpoint ships in bf16.
- It quoted the anti-pattern *"Implementing unnecessarily high precision for all operations regardless of user needs"* (SUS02-BP03).

**Why I chose it:**
1. **It hits the people the service is for.** Latency is what a workshop room full of builders feels, and cost per decision decides whether I can keep the service free.
2. **It can be measured.** I already had a load test, so I added a cost-per-1k-decisions estimate from MicroVM baseline-plus-consumption pricing. That was finding M18.
3. **It is a one-line idea with a real catch.** Setting a dtype was not enough. The upstream library *upcasts bf16 to fp32 on every CPU*, with a comment saying bf16 was slower on an Apple M3. That holds on a laptop. It does not hold on Graviton3 and Graviton4, which have native bf16 instructions.

## What I changed

- **`microvm/app.py`:** when `DECIDER_PRECISION=bf16`, skip the upstream CPU upcast and keep the checkpoint's bf16 weights. The readout head stays fp32. `/info` now reports precision, the torso dtype, resident memory and CPU seconds.
- **`microvm/Dockerfile`:** `ENV DECIDER_PRECISION=bf16`.
- **`scripts/mvm.py loadtest`:** reads memory and CPU time from each MicroVM before and after the test, and prints the estimated cost per 1k decisions.

I rebuilt the image, and the pool rolled to the new version on its own.

## Before and after, measured

Each side is 3 runs of `mvm.py loadtest --clients 6 --requests 6` on the live endpoint, with the same region, settings and request. I report the median.

| | fp32 (before) | bf16 (after) | Change |
|---|---|---|---|
| p50 round trip | 7,678 ms | 3,687 ms | **−52%** |
| p90 round trip | 9,508 ms | 5,109 ms | **−46%** |
| Model memory (RSS) | 8.7 GB | 4.0 GB | **−54%** |
| Est. cost per 1k decisions | $0.629 | $0.202 | **−68%** |
| Answers on the validation request | urgent 0.858, billing 0.773 | urgent 0.857, billing 0.779 | within 0.006 |

**Caveats:**
- The fp32 pool ran on Graviton3 and Graviton4; the bf16 pool ran on Graviton4 only, so part of the latency gain may be the chip. The memory saving does not depend on the chip.
- Both pools had one ~75 s outlier request. More on that below.
- The cost is an estimate from public pricing.

## The review kept paying off

**H5: no backup of the API key table.** I added point-in-time recovery and Retain policies. I then restored the table to a new table and compared the two: 1/1 key and 2/2 items, identical hashes.

**H3: no alarms anywhere.** I added an SNS topic with email, plus 7 CloudWatch alarms: 5xx, router exceptions, Lambda errors, throttles, failed MicroVM launches, lost MicroVMs, and a slow p90.

**Two hours later, the endpoint went down for real.**
- The pool's MicroVM said RUNNING and its `/info` said "ready", but every model request hung.
- The new alarms went to ALARM on their own, at 09:26:16 and 09:26:27 UTC.
- This was exactly review finding **M11**: *"health judged by MicroVM state"*.

**M11: self-healing.**
- The router now probes the MicroVM's `/health`.
- When it finds a MicroVM that is RUNNING but not answering, it terminates it and launches a fresh one from the snapshot.
- **Deployed live, it healed the outage.** The request that found the dead MicroVM was answered **200 in 13.6 s**.
- Before the fix, every request would have kept failing until that MicroVM retired near the end of its 8-hour lifetime, or until I noticed and terminated it by hand.

Digging further, I found the deeper failure: an evaluation can hang with **0% CPU** while `/health` still says OK. So the MicroVM now answers `/health` itself and returns **503 "stuck"** once an evaluation has held the engine for 60 seconds. A watchdog logs the stuck thread's stack, so the next hang will show its root cause. I have not found that root cause yet, and I say so.

**H2: one API key could starve everyone.** Each key may now have only 2 requests in flight; a third gets a polite 429. I ran a noisy-neighbour test: 8 clients flooding on key A, while key B sends one request at a time. The table shows key B's latency, two runs each:

| Key B | No limit (before) | Limit 2 (after) |
|---|---|---|
| p50 | 5.3 s / 5.0 s | **1.4 s / 1.5 s** |
| p90 | 7.7 s / 68 s | **3.0 s / 2.9 s** |
| Requests refused | 2 got 429 because the pool was full | none |

**H6: no version control or tests.** The project is now this public repo, with 21 offline tests, `cfn-lint`, and a website build in GitHub Actions on every push.

## Running the skill again

I ran the same skill a second time, on 2026-11-30, against the changed workload and the live framework: all 261 best-practice pages read again, 10 of 10 spot-checked pages matched, full report in [`review/after.md`](after.md) and evidence in [`aws-well-architected-review-ledger/`](../aws-well-architected-review-ledger/).

| Workload pillars (216 BPs) | Review 1 | Review 2 |
|---|---|---|
| High-risk gaps | 9 | **1** |
| Implemented | 44 | **56** |
| Cannot Determine | 29 | **8** |
| High findings | 6 | **1** |

Pillar scores moved up where the fixes landed: Operational Excellence 2 to 3, Performance Efficiency 3 to 4, Sustainability 3 to 4. Security, Reliability and Cost stayed at 3, 3 and 4, and overall maturity stayed at 3.

The one High that is left is the one I did not fix: I still deploy with a long-lived administrator IAM key. This time the skill also read account-level evidence, and it found that the same user has no MFA. That is the first thing I will fix. The review also found Medium gaps I had not thought about, such as running the workload in the organization's management account and having no CloudTrail trail. I am leaving them in the report rather than hiding them.

## Who benefits

- **The builders in my user group** get answers about twice as fast. One noisy app can no longer make them wait. An outage now heals itself instead of lasting hours.
- **I can keep it free.** Cost per 1k decisions fell by two thirds, and the API key table can no longer be lost to one bad deploy.
- **Anyone serving a model on CPU** can take the lesson: check what precision your library actually runs. A sensible default on a laptop can double your memory bill on Graviton.

## What I learned

The best finding was the one I did not expect, and its evidence came from my own `/info` endpoint. The second-best finding was the one I underrated: *"health judged by MicroVM state"* sounded theoretical until it took the service down, and the alarms the review asked for were the ones that caught it.
