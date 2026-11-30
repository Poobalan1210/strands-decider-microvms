# Video script (3 minutes)

Record the screen at 1080p with your voice over it. The times are targets, and the lines in quotes are what you say: about 360 words, roughly 2.5 minutes of speech, which leaves room for pauses and screen changes. Everything you show already exists: the website, the terminal, the AWS console and `review/`.

Story in one line: **the review found a waste; fixing it exposed a hidden bug; measuring found and fixed that too.**

---

**0:00–0:15 · Hook** (website Home page, then the Well-Architected Review page)
> "This is Strands Decider: a decision model I host on AWS Lambda MicroVMs, so builders can call it without running a model themselves. I asked an AI agent to review it against all 261 Well-Architected best practices. It found a waste I'd never have seen, and fixing it exposed a bug I'd never have found."

**0:15–0:35 · Running the skill** (Claude Code with the prompt; scroll `review/before.md`: the Coverage Audit, then the High findings)
> "I ran the Agent Toolkit Well-Architected Review skill by name, in Claude Code. It read every best-practice page live and cited file-and-line evidence for each one. Zero Critical, six High, eighteen Medium."

**0:35–1:00 · The finding: H4** (Findings page, Review 1, open H4; then `/info` JSON showing `bf16` in `cpu_features`)
> "The surprise was H4: my model ran in 32-bit floats, nine gigabytes, on a 4-gigabyte MicroVM baseline. My own info endpoint showed the Graviton chip supports bf16. The catch: the library upcasts to fp32 on every CPU, because bf16 was slow on a MacBook. On Graviton it isn't."

**1:00–1:15 · The change** (The fix page: the Dockerfile diff and the list of changed files)
> "So I keep the bf16 weights on CPU, rebuild the image, and teach the load test to estimate cost per thousand decisions."

**1:15–1:40 · Before and after** (Before & after metric cards; terminal with `review/baseline.txt` and `review/after.txt` side by side)
> "Same load test, three runs each. Median latency down fifty-two percent, memory down fifty-four, estimated cost per thousand decisions down sixty-eight. Same answers, within six thousandths."
Show the caveat on screen: *fp32 ran on Graviton3 and 4, bf16 on Graviton4 only.*

**1:40–2:05 · The outage the review predicted** (CloudWatch alarm history at 09:26; router logs `unhealthy` → `launch` → `status 200, 13.6 s`)
> "I added the alarms and backups it asked for. Two hours later a MicroVM said RUNNING but stopped answering. The new alarms caught it. That was finding M11, so I built self-healing: the router replaces a dead MicroVM, and the request still gets its answer."

**2:05–2:35 · What the fix uncovered** (The fix page, "What the fix uncovered"; then the gap table in `review/fixes.md`)
> "But it kept happening. So I measured: after three idle minutes the process lost over a gigabyte, and the next request took nineteen seconds. In bf16 the weights stayed memory-mapped from disk, and the kernel dropped them while idle. The old fp32 upcast had been copying them by accident. Copying them on purpose holds memory steady. Most requests after idle now take about two seconds; one cause of slow requests is still open, and I show it."

**2:35–2:55 · The re-run** (Findings page severity chart, review 1 vs review 2; then the "Still open" card)
> "I ran the skill again. High findings: six to one. Then I fixed its new findings too: expiring keys, playbooks on every alarm, security scanning, which patched twenty known vulnerabilities. The High that's left is my own admin access, and it's next."

**2:55–3:00 · Close** (Review page with the GitHub and report links)
> "Faster, cheaper, and honest about what's open. The code and both reviews are on GitHub."

---

**Recording tips**
- Rehearse once with a timer. If you run long, shorten the 2:35 section first; keep "What the fix uncovered", because it is the most original part.
- Zoom the browser to 125% so the numbers are readable.
- Don't show API keys, the `.env.decider` file, or the alert email address. The router URL is fine to show, because it needs a key.
- Record the website from `localhost:5173` (`npm --prefix web run dev`) if the published site has not been updated yet.
