# Hackathon context: "Let the Agent Review you" (AWS Builder Center)

Deadline: Tue Dec 1, 2026, 1:29 PM IST (Nov 30, 11:59 PM PST).
Page: https://builder.aws.com/build/hackathons/7a94862a-95ea-37c2-9644-710d158a1316

## Rules (from the hackathon page)
- Run the **Agent Toolkit Well-Architected Review skill** on this project inside a coding agent (Claude Code).
- Prompt the agent to use that skill by name, so it doesn't run a generic review.
  (The paid AWS Well-Architected Agent is a different product and not part of this hackathon.)
- Implement at least one recommendation and show a measurable before/after.
- Submit three things: a short write-up (what it is, the recommendation, why you chose it, what changed),
  a video of 3 minutes or less (before, the change, after), and a link to the code (public GitHub repo).
- Judging, 25% each: innovation and originality, craft and execution, usefulness and impact, creativity and storytelling.

## Use case
A free, shared Strands Decider endpoint (strands-decider-2B) on AWS Lambda MicroVMs, so community
builders (AWS User Group Madurai) can call a fast decision model without hosting it themselves.

## Preliminary gaps seen in the code (to be confirmed by the skill; this is not its output)
1. fp32 model (~9 GB). Each MicroVM handles one request at a time (engine lock), MaxVms=2.
   Possible fix: bf16. Metric: p50/p90 latency and cost per 1k decisions.
2. No per-API-key rate limit; one key can use all of the router's reserved concurrency (20).
   Possible fix: per-key throttling. Metric: noisy-neighbour load test, other users' latency and errors.
3. DynamoDB table holding all API key hashes has no PITR or DeletionPolicy: Retain.
4. No CloudWatch alarms or dashboard; 7-day log retention.
5. Image, IAM roles and bucket are created by scripts/mvm.py (boto3), not by CloudFormation.
6. Function URL AuthType NONE (auth is checked in code), CORS "*", API keys never expire.

## Measurement
Use `python scripts/mvm.py loadtest --key KEY --clients N --requests M` for before and after,
with identical settings. Also re-run the skill after the fix and show its findings count dropping.

## Plan
- Sun night: push this repo to GitHub (keep .env.decider out), run the skill, save its output to
  review/before.md, make sure the stack is deployed, save a baseline loadtest to review/baseline.txt.
- Mon: implement the chosen fix(es), redeploy, run the loadtest again, re-run the skill (review/after.md).
- Mon night: video and write-up. Tue morning: publish on Builder Center well before 1:29 PM IST.
