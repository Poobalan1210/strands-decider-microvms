# Video script (final, 2:46)

Narrated by Amazon Polly (voice **Matthew**, generative engine), with a numbered chapter label and subtitles on every scene. It is built by [video/make_story.py](video/make_story.py) from the website captures and the evidence slides; see [video/README.md](video/README.md).

The story of one fix (H4), found by a Well-Architected review with the AWS Agent Toolkit skill: why Strands Decider exists (no hosted provider for its models), a live request, how the review found the issue, how big it was, the fix, how it helped, and the twist the fix exposed.

**1 · The problem** (on screen: the poster)
> Last week, my model took up to nine and a half seconds to answer a question. I thought that was just what AI costs. Then I ran a Well-Architected review on my build, and it showed me I was wrong.

**2 · What I built** (on screen: `c_home`, `s01_arch`)
> Strands Decider models had no hosted provider. To use one, you had to run the model yourself. So I built one. Developers send it a support message or a review, ask typed questions, and get calibrated answers back, from a small pool of AWS Lambda MicroVMs.

**3 · Live, right now** (on screen: `s02b_live`)
> Here it is, live, tonight. A support message goes in. Urgent: yes. Team: billing. The writer: frustrated. With the MicroVM awake, that answer took under two seconds.

**4 · The review** (on screen: `s02_skill`)
> I ran the AWS Agent Toolkit Well-Architected Review skill in Claude Code. It read all 261 best-practice pages, and checked each one against my code. Six High findings. The one I didn't see coming was H4. This is the story of that one fix.

**5 · The finding** (on screen: `c_fix_found`, `s03_info`)
> My model was running in 32-bit floats. Nine gigabytes, on a MicroVM with a four-gigabyte baseline. And my own info endpoint showed the Graviton chip supports bf16. The library was quietly upcasting every weight, because bf16 was slow on a laptop. On Graviton, it isn't. Every request paid for it: almost eight seconds at the median, and sixty-three cents per thousand decisions, on a service I want to keep free.

**6 · The fix** (on screen: `c_fix_changed`)
> The fix was small. I kept the checkpoint's bf16 weights, rebuilt the image, and taught my load test to measure cost.

**7 · The result** (on screen: `s05_results`)
> Same load test, three runs each. Median latency, down fifty-two percent. Memory, down fifty-four. Cost per thousand decisions, down sixty-eight. And the answers didn't change. For a developer calling it, an answer now comes back in under four seconds, instead of almost eight.

**8 · The outage** (on screen: `s06_outage`)
> The review also said I had no alarms. Two hours after I added them, they fired. A MicroVM said it was running, but it wasn't answering anyone. Another finding had warned me, so I built self-healing: replace the dead MicroVM, and still answer the request.

**9 · The twist** (on screen: `s07_gaps`, `c_fix_timeline`)
> But MicroVMs kept going quiet. Five in one day. So I measured. After three idle minutes, the model's memory had shrunk by over a gigabyte, and the next answer took nineteen seconds. The cause was my own fix. In bf16, the weights were still mapped from disk, and the kernel dropped them while the MicroVM sat idle. Copying them into memory fixed it. Most answers after a pause are back to about two seconds.

**10 · The review, again** (on screen: `c_findings_list`, `c_review_open`)
> Then I ran the review again. High findings went from six, to one. And that last one is my own admin access, so it's next.

**11 · The lesson** (on screen: `s09_close`)
> The review didn't just make my build faster and cheaper. It showed me where to look. And measuring showed me when to keep looking.
