# Well-Architected review → bf16 on Lambda MicroVMs: −52% p50 latency, −68% cost, and the hidden bug it exposed

**The review said my model was too big. Shrinking it exposed a bug I would never have found.**

Code: https://github.com/Poobalan1210/strands-decider-microvms · Website: https://d3icqfxjp9q43w.cloudfront.net/ · Video (3 min): VIDEO_LINK

> **TL;DR**
> - **What:** Strands Decider models had no hosted model provider, so I built one: a shared endpoint on AWS Lambda MicroVMs that suspends when idle.
> - **Finding:** the AWS Agent Toolkit Well-Architected Review skill (H4, PERF02-BP03) flagged that my 2B model ran in fp32, about 9 GB, on a 4 GB Lambda MicroVM baseline, although the Graviton CPU supports bf16.
> - **Fix:** serve it in bf16. Measured over 3 load-test runs each, with answers unchanged: **p50 latency −52%, memory −54%, estimated cost per 1,000 decisions −68%**.
> - **Twist:** in bf16 the weights stayed memory-mapped from disk, and the kernel dropped them whenever the MicroVM sat idle. I measured it, found the cause and fixed it; the review's self-healing advice kept users served meanwhile. A re-run of the skill: High findings **6 → 1**.

*This entry is about one recommendation, H4: what the review found, the fix, the measured result, and what the fix uncovered. The rest of the review is summarised briefly at the end.*

## What I built

**Strands Decider models had no hosted model provider.** To use one, you had to download a 2B-parameter model and run it yourself. So I built one: a shared, hosted provider for Strands Decider models. Your app sends a piece of text, such as a support message, a review or a form answer, along with typed questions. It gets back calibrated answers:

```
"Help! My payouts have been failing for 3 days!"
  → is_urgent: yes (0.86) · team: billing (0.78) · frustration: frustrated
```

Hosting the model is the part most builders cannot do, so I host it once for everyone:

- One HTTPS URL with API keys.
- A router Lambda that checks the key and picks a MicroVM.
- A small pool of **AWS Lambda MicroVMs** on Graviton. Each one starts from a snapshot with the model already loaded, and suspends when idle.

I built it in a weekend. It worked, and I thought it was solid.

## Running the skill

The review was done by the **AWS Agent Toolkit Well-Architected Review skill**, run inside Claude Code (not the separate AWS Well-Architected Agent product). I used this prompt: *"Use the aws-well-architected-review skill from the Agent Toolkit to review this project (infra/router.yaml, router/, microvm/, scripts/mvm.py)"*. I ran it in full mode.

The skill pulled the live framework index and **read all 261 best-practice pages**: the six pillars plus Cloud Foundations.
- It judged each page against my code, citing file and line evidence.
- It wrote a ledger with one row per best practice, each quoting the page's opening and closing words as proof it was read.
- A spot-check re-read 10 sampled pages, and all 10 rows matched.

**Result:** 0 Critical, 6 High, 18 Medium, 16 Low; maturity 3 of 5. The summary gave credit first: *"The design is sound: serverless, self-healing, pay-per-use … The operating layer is missing."*

## The recommendation I chose: H4, fp32 on a 4 GB baseline (PERF02-BP03)

Most of the High findings were things I half expected, such as alarms and backups. **H4 was the one I did not see coming.**

- My model loaded with no dtype, so it ran in fp32 and took about **9 GB**.
- A Lambda MicroVM's baseline is 4 GB. Memory above the baseline is billed while in use, so every request burst past it.
- The review spotted that my own `/info` endpoint already reported **bf16 support on the Graviton host**, and that the checkpoint ships in bf16.
- It quoted the anti-pattern *"Implementing unnecessarily high precision for all operations regardless of user needs"* (SUS02-BP03).

**Why I chose it:**
1. **It hits every user on every request.** Latency is what a room full of builders feels, and cost per decision decides whether I can keep the service free.
2. **It can be measured.** I already had a load test, so I added an estimate of cost per 1,000 decisions from MicroVM baseline-plus-consumption pricing.
3. **It looked like a one-line fix, with a catch.** Setting a dtype was not enough. The upstream library *upcasts bf16 to fp32 on every CPU*, with a comment saying bf16 was slower on an Apple M3. That may hold on a laptop. It does not hold on Graviton3 and Graviton4, which have native bf16 instructions.

## What I changed

- **`microvm/app.py`:** when `DECIDER_PRECISION=bf16`, skip the upstream CPU upcast and keep the checkpoint's bf16 weights. The readout head stays fp32. `/info` now reports precision, memory and CPU time.
- **`microvm/Dockerfile`:** `ENV DECIDER_PRECISION=bf16`.
- **`scripts/mvm.py loadtest`:** reads memory and CPU time from each MicroVM before and after a run, and prints the estimated cost per 1,000 decisions.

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
- The fp32 pool ran on Graviton3 and Graviton4, while the bf16 pool ran on Graviton4 only, so part of the latency gain may come from the chip. The memory saving does not depend on the chip.
- The cost is an estimate from public pricing.

## What the fix uncovered

Self-healing, which another finding (M11) had prompted, kept the service up, but it kept having to: 5 MicroVMs stopped answering in one day. Each time, the MicroVM's own log went quiet after launch, as if the process had frozen. So I measured it on a test MicroVM with nothing else touching it:

| Idle gap | Process memory before the next request | Next request (model time) |
|---|---|---|
| 1 minute | 3.53 GB | 2.1 s |
| 3 minutes | **2.26 GB** | **19.1 s** |
| 5 minutes | **1.07 GB** | **15.4 s** |

Memory was leaving the process while it sat idle, and the next request paid to bring it back. That pointed to pages backed by files, and to the cause.
- In bf16 the checkpoint's dtype already matches, so the loader hands back tensors that are still **memory-mapped from the safetensors files**.
- The kernel may drop those pages when idle, and then every page has to be read back from the snapshot disk.
- In fp32 the upcast had been making private copies of the weights as a side effect. My fix removed the copy along with the waste.

The fix is to copy the weights into private memory once at load. On a new image, memory now holds at 4.6 GB through every idle gap. Five of seven first requests after idle took 1.6–3.1 s, where the old image took 15–19 s after 3 to 5 idle minutes.

Two were still slow (8.2 s and 15.1 s), with the same CPU time as fast requests, so the process was waiting, not working. New steal and iowait counters on the next image showed what it waits on: a slow request had 20 s of iowait and zero steal. The host wasn't holding it back; it was slow disk reads, likely of library code dropped while idle. That one is still open.

I also stopped new images from going live on their own. The pool is pinned to a checked version, and the pin moves only after the answers and the idle test pass. It now runs the fixed image.

## The rest of the review, briefly

The same review found more, and I fixed the High findings too:

- **H5, no backup of the API key table.** I turned on point-in-time recovery and Retain policies. Then I restored the table to a new one and compared them: 1 of 1 key and 2 of 2 items came back with identical hashes.
- **H3, no alarms anywhere.** I added an SNS topic and 7 CloudWatch alarms.
- **Two hours later, the endpoint went down for real.**
  - A MicroVM said RUNNING, but the model did not answer.
  - The new alarms went to ALARM on their own, at 09:26 UTC.
  - This was exactly finding **M11**, *"health judged by MicroVM state"*.
  - I built self-healing: the router probes `/health`, replaces a MicroVM that does not answer, and still answers the request. The request that found the dead MicroVM got a **200 in 13.6 s**.
- **H2, one key could starve everyone.** Each key may now have 2 requests in flight. In a noisy-neighbour test, a quiet key's p90 went from **7.7–68 s to 3.0 s**.
- **H6, no version control.** The project is now a public repo. CI runs 33 tests, cfn-lint, pip-audit, bandit and gitleaks on every push.

### Running the skill again

I ran the same skill again on the changed workload: all 261 pages read again, and 10 of 10 spot-checked pages matched.

| Workload pillars (216 BPs) | Review 1 | Review 2 |
|---|---|---|
| High-risk gaps | 9 | **1** |
| Implemented | 44 | **56** |
| High findings | 6 | **1** |

Pillar scores rose where the fixes landed: Operational Excellence 2 → 3, Performance Efficiency 3 → 4, Sustainability 3 → 4. Overall maturity stayed at 3.

Then I worked on review 2's own findings:
- **Load-test targets:** p90, cost and success-rate targets; the load test now fails when it misses one.
- **API keys:** keys expire after 90 days, the router records when each was last used, and keys can be rotated.
- **Playbooks:** a playbook for every alarm, linked from the alarm itself.
- **Logs:** kept 30 days, with saved queries.
- **Metrics:** a dashboard and tracing.
- **Dependency scanning:** it found 20 known vulnerabilities in the image. I moved to torch 2.13; there are now 0, and answers are within 0.0009.

**What is still open, in the open.**
- The one High left is about my AWS account, not the code: I still deploy with a long-lived administrator key, without MFA.
- Review 2 also found gaps I had never considered:
  - the workload runs in the organization's management account;
  - there is no CloudTrail trail;
  - there is no WAF.
- They are in the report and on the website rather than hidden.

## Who benefits

- **Builders using the endpoint** get answers about twice as fast. One noisy app can no longer make them wait, and a frozen MicroVM is replaced instead of failing for hours.
- **I can keep it free.** Cost per 1,000 decisions fell by two thirds, and the API key table can no longer be lost to one bad deploy.
- **Anyone serving a model on CPU** can take two lessons:
  - check what precision your library actually runs at;
  - check whether your weights are memory-mapped. A default that is fine on a laptop can double your memory bill, or quietly page your model out, on a MicroVM.

## What I learned

The best finding was the one I did not expect, and its evidence came from my own `/info` endpoint. The second best was the one I underrated: *"health judged by MicroVM state"* sounded theoretical until it took the service down, and the alarms the review asked for were what caught it.

The real lesson came after: a correct fix can change behaviour you never knew you depended on. The review told me where to look, and measuring before and after told me when to keep looking.
