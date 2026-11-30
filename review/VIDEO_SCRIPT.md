# Video script (under 3 minutes)

Record the screen at 1080p, with your voice over it. Times are targets. Lines in quotes are what you say. Everything shown already exists: the website (Review pages), the terminal, the AWS console and `review/`.

---

**0:00–0:15 · Hook** (website Home page, then the Review page hero)
> "This is Strands Decider: a free AI decision model I host for my AWS User Group, on AWS Lambda MicroVMs. I asked an AI agent to review it against all 261 AWS Well-Architected best practices. It found something I never would have, and then it predicted an outage that really happened."

**0:15–0:40 · Running the skill** (Claude Code, the prompt, then scroll `review/before.md`: Coverage Audit and the High findings)
> "I ran the Agent Toolkit Well-Architected Review skill by name, in Claude Code. It read every best-practice page live and cited file and line evidence for each one. Result: zero Critical, six High, eighteen Medium."

**0:40–1:10 · The finding: H4, fp32 versus bf16** (Findings page, open H4; then `/info` JSON showing `cpu_features: bf16`; then the upstream comment about the M3)
> "The one that surprised me: my model was running in 32-bit floats, nine gigabytes, on a 4-gigabyte MicroVM baseline. And my own info endpoint showed the Graviton chip has native bf16. The catch: the library silently upcasts to fp32 on every CPU, because bf16 was slow on a MacBook. On Graviton it isn't."

**1:10–1:35 · The change** (the diff on the Fix page: the four lines in app.py and the one in the Dockerfile)
> "The fix is small: keep the bf16 weights on CPU, rebuild the image, and let the pool roll itself to the new version. I also taught the load test to estimate cost per thousand decisions."

**1:35–2:00 · Before and after** (the Before & after page metric cards; split the terminal with `review/baseline.txt` and `review/after.txt`)
> "Same load test, three runs each. Median latency down 52 percent. Memory down 54 percent. Estimated cost per thousand decisions down 68 percent. Same answers, within six thousandths."
Say the caveat on screen: "fp32 ran on Graviton3 and 4, bf16 on Graviton4 only."

**2:00–2:35 · The outage** (CloudWatch alarm history showing the 5xx and exceptions alarms in ALARM at 09:26; then the router log lines: `unhealthy` → `launch` → `status 200, 13584 ms`)
> "I also fixed the backups and added the alarms the review asked for. Two hours later the endpoint went down: the MicroVM said RUNNING, but the model was dead. The new alarms caught it. That was the review's finding M11, so I built self-healing: the router probes health, replaces the dead MicroVM, and the request that found it still got its answer, in 13 seconds."

**2:35–2:55 · Fairness and the re-run** (`review/fairness.txt`; the Findings page severity chart, review 1 versus review 2)
> "And one noisy key can no longer starve the rest: the quiet user's latency dropped from five seconds to one and a half. I ran the skill again on the result: High findings went from six to one, and the one left is my own admin key, which is next."

**2:55–3:00 · Close** (the Review page with the GitHub link)
> "Faster, cheaper, and it heals itself. Code and the full review are on GitHub."

---

**Recording tips**
- Rehearse once with a timer. Cut words, not sections.
- Zoom the browser to 125% so the numbers are readable.
- Don't show your API keys or the `.env.decider` file. The router URL is fine to show; it needs a key.
