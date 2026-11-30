# Strands Decider: a Well-Architected review showed my model was twice the size it needed to be. Fixing it made answers 2× faster, 3× cheaper, and exposed a hidden bug.

**A hosted provider for Strands Decider models on AWS Lambda MicroVMs, reviewed with the AWS Agent Toolkit Well-Architected Review skill.**

Code: https://github.com/Poobalan1210/strands-decider-microvms · Website and live demo: https://d3icqfxjp9q43w.cloudfront.net/ · Video (2:46): https://youtu.be/lHJs-PfKZ5c

![The review said my model was too big. Shrinking it exposed a bug I would never have found.](images/01-poster.png)

> **Summary**
> - **What I built.** Strands Decider models had no hosted model provider, so I built one: a shared endpoint on AWS Lambda MicroVMs that suspends when idle.
> - **The recommendation.** The Well-Architected review rated **H4 (PERF02-BP03) High**: my 2B model ran in fp32, about 9 GB, on a 4 GB MicroVM baseline, although the Graviton CPU supports bf16.
> - **Why I chose it.** It hit every user on every request: almost 8 s median latency and $0.63 per 1,000 decisions, on a service I want to keep free.
> - **What I changed.** Serve the checkpoint's bf16 weights instead of the library's silent fp32 upcast.
> - **The result.** Over 3 load-test runs each, with answers unchanged: **p50 latency −52%, memory −54%, cost per 1,000 decisions −68%**. A developer now gets an answer in under 4 s instead of almost 8.
> - **The twist.** In bf16 the weights stayed memory-mapped from disk, and the kernel dropped them when the MicroVM sat idle. I measured it, found the cause and fixed it.
> - **Try it.** Website Playground → **Use the demo key** → **Ask the model**. No sign-up needed.

## What I built

To use a Strands Decider model, you had to download a 2B-parameter model and run it yourself. Most builders can't, so I host it once for everyone. Your app sends a piece of text and typed questions, and gets calibrated answers back:

```
"Help! My payouts have been failing for 3 days!"
  → is_urgent: yes (0.86) · team: billing (0.78) · frustration: frustrated
```

A router Lambda checks the API key and picks a MicroVM. Each MicroVM starts from a snapshot with the model already in memory, and suspends when idle.

![Architecture: your app, a router Lambda with DynamoDB, and a pool of Lambda MicroVMs on Graviton](images/02-architecture.png)

## Running the review

In Claude Code I ran the **AWS Agent Toolkit Well-Architected Review skill** (not the separate AWS Well-Architected Agent product) with this prompt: *"Use the aws-well-architected-review skill from the Agent Toolkit to review this project (infra/router.yaml, router/, microvm/, scripts/mvm.py)"*.

It read all **261 best-practice pages** live and judged each one against my code, with file and line evidence. A spot-check re-read 10 sampled pages, and all 10 matched. The result: 0 Critical, 6 High, 18 Medium and 16 Low findings.

## The finding: H4, a model twice the size it needed to be

- The model loaded with no dtype, so it ran in fp32 and took about **9 GB**, on a MicroVM whose baseline is 4 GB. Memory above the baseline is billed while in use.
- The review spotted that my own `/info` endpoint already reported **bf16 support on the Graviton host**, and that the checkpoint ships in bf16.
- It quoted the anti-pattern *"Implementing unnecessarily high precision for all operations regardless of user needs"* (SUS02-BP03).

![Finding H4: fp32 (about 9 GB) on a 4 GB baseline, while /info shows the Graviton CPU supports bf16](images/03-finding.png)

**Why I chose it:** it affects every request from every user; it can be measured with my own load test; and it looked like a one-line fix with a catch. The upstream library *upcasts bf16 to fp32 on every CPU*, because bf16 was slower on an Apple M3. That doesn't hold on Graviton3 and Graviton4, which have native bf16 instructions.

## What I changed

- `microvm/app.py`: with `DECIDER_PRECISION=bf16`, skip the CPU upcast and keep the bf16 weights. The readout head stays fp32.
- `microvm/Dockerfile`: `ENV DECIDER_PRECISION=bf16`.
- `scripts/mvm.py loadtest`: reads memory and CPU time from each MicroVM and estimates the cost per 1,000 decisions.

## Before and after

The same load test (`mvm.py loadtest --clients 6 --requests 6`) on the live endpoint, 3 runs each, median:

| | fp32 (before) | bf16 (after) | Change |
|---|---|---|---|
| p50 round trip | 7,678 ms | 3,687 ms | **−52%** |
| p90 round trip | 9,508 ms | 5,109 ms | **−46%** |
| Model memory | 8.7 GB | 4.0 GB | **−54%** |
| Cost per 1k decisions (estimate) | $0.629 | $0.202 | **−68%** |
| Answers on the validation request | urgent 0.858, billing 0.773 | urgent 0.857, billing 0.779 | within 0.006 |

![Before and after: p50 7.7 s to 3.7 s, memory 8.7 GB to 4.0 GB, cost per 1,000 decisions $0.629 to $0.202](images/04-results.png)

**Caveat:** the fp32 pool ran on Graviton3 and Graviton4, and the bf16 pool on Graviton4 only, so part of the latency gain may come from the chip. The memory saving doesn't depend on the chip.

## What the fix uncovered

The review had also flagged that health was judged only by MicroVM state (M11), so I had built self-healing: the router replaces a MicroVM that stops answering, and still answers the request. In one day it replaced **5** MicroVMs. So I measured on a test MicroVM with no other traffic:

| Idle gap | Process memory before the next request | Next request |
|---|---|---|
| 1 minute | 3.53 GB | 2.1 s |
| 3 minutes | **2.26 GB** | **19.1 s** |
| 5 minutes | **1.07 GB** | **15.4 s** |

![Idle gaps: memory fell to 1.07 GB and the next request took 15-19 s; the fixed image holds 4.6 GB, about 2 s](images/05-idle-memory.png)

The cause was my own fix. In bf16 the checkpoint's dtype already matches, so the loader returns tensors that are still **memory-mapped from the safetensors files**, and the kernel drops those pages while the MicroVM is idle. In fp32, the upcast had been making private copies of the weights as a side effect.

The fix copies the weights into private memory once at load. Memory now holds at 4.6 GB through every idle gap, and 6 of 7 first requests after idle took 1.7–2.4 s. One was still slow (18.3 s): its counters showed 20 s of disk wait and no CPU steal. That one is still open.

## The rest of the review, briefly

- **H3, no alarms.** I added 7 CloudWatch alarms. Two hours later they fired on a real outage; self-healing answered the affected request in 13.6 s.
- **H5, no backup of the API key table.** Point-in-time recovery, plus a restore test that returned every key.
- **H2, one key could starve everyone.** 2 requests in flight per key; a quiet key's p90 went from 7.7–68 s to 3.0 s.
- **H6, no version control.** A public repo; CI runs 33 tests, pip-audit, bandit and gitleaks on every push.
- **Re-run.** I ran the skill again: High findings **6 → 1**, High-risk gaps 9 → 1, and practices fully in place 44 → 56. I then fixed some of its new findings too: expiring API keys, playbooks on every alarm, and dependency scanning, which patched 20 known vulnerabilities in the image.
- **Still open.** The last High is about my AWS account, not the code: the administrator signs in without MFA. Review 2 also found that the workload runs in the organization's management account, with no CloudTrail trail and no WAF.

![The outage: alarms at 09:26 UTC, then self-healing answered the request in 13.6 s](images/06-outage.png)

## What the review got right, and what it missed

**Right.** It used evidence I'd built myself (`/info` reporting bf16). It predicted an outage two hours before it happened. And on the second run it looked at the AWS account as well as the code.

**Missed.** It can't see runtime behaviour. Nothing in the code says the bf16 weights stay memory-mapped, or that the kernel drops them while idle; only measuring showed that.

## Check it yourself

![A live request: a support message in, typed answers out in under 2 seconds](images/07-live.png)

- **Try it:** the website Playground, then **Use the demo key**. The key allows 2 requests at a time and expires on 2026-12-19. The first answer after a quiet spell can take up to about 25 s while a MicroVM wakes; after that, about 2 s.
- **Every number and where it came from:** [`review/fixes.md`](https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/fixes.md). Raw load tests: [`review/baseline.txt`](https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/baseline.txt) and [`review/after.txt`](https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/after.txt). Both reviews: [`review/before.md`](https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/before.md) and [`review/after.md`](https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/after.md).
- **Run it:** `python -m unittest discover router/tests` (22 tests, no AWS account needed). On your own deployment, `python scripts/mvm.py loadtest --clients 2 --requests 12` prints p50/p90 and cost per 1,000 decisions, and fails if a target is missed.

## Who benefits

- **Developers calling Strands Decider** get answers about twice as fast, and a MicroVM that stops answering is replaced instead of failing for hours.
- **I can keep it free:** the cost per 1,000 decisions fell by two thirds.
- **Anyone serving a model on CPU:** check what precision your library actually runs at, and whether your weights are memory-mapped. A default that is fine on a laptop can double your memory, or quietly page your model out.

## What I learned

The best finding was the one I didn't expect, and its evidence came from my own endpoint. A correct fix can change behaviour you never knew you depended on. The review showed me where to look; measuring showed me when to keep looking.

## Links

**The app** (website)
- Home: https://d3icqfxjp9q43w.cloudfront.net/
- Try it live, no sign-up (press **Use the demo key**): https://d3icqfxjp9q43w.cloudfront.net/#/playground
- Docs and API: https://d3icqfxjp9q43w.cloudfront.net/#/docs

**The Well-Architected review** (website)
- Before and after, and what is still open: https://d3icqfxjp9q43w.cloudfront.net/#/review
- Every finding from both reviews, with its status: https://d3icqfxjp9q43w.cloudfront.net/#/review/findings
- The fix, measured, and what it uncovered: https://d3icqfxjp9q43w.cloudfront.net/#/review/fix

**The details** (GitHub)
- Code: https://github.com/Poobalan1210/strands-decider-microvms
- Review 1 report: https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/before.md
- Review 2 report: https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/after.md
- Evidence ledger, one row per best practice: https://github.com/Poobalan1210/strands-decider-microvms/blob/main/aws-well-architected-review-ledger/index.md
- Every fix, step by step, with evidence: https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/fixes.md
- Raw load tests: [fp32 (before)](https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/baseline.txt) · [bf16 (after)](https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/after.txt) · [noisy-neighbour test](https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/fairness.txt)
- Incident playbooks: https://github.com/Poobalan1210/strands-decider-microvms/blob/main/docs/playbooks.md
- Video script: https://github.com/Poobalan1210/strands-decider-microvms/blob/main/review/VIDEO_SCRIPT.md
