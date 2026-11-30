// Site content. Update `results` only with measured numbers; leave null until measured.
// Statuses are as of the date in `review.statusDate`; each "fixed" item was checked in the
// AWS account (review/fixes.md has the evidence).

export type Severity = "Critical" | "High" | "Medium" | "Low";
export type Status = "open" | "in-progress" | "fixed";

export const STATUS_LABEL: Record<Status, string> = { fixed: "fixed", "in-progress": "partly fixed", open: "open" };

export interface Metric {
  key: string;
  label: string;
  unit: string;
  digits: number;
  prefix?: boolean;
  lowerIsBetter: boolean;
  before: number | null;
  after: number | null;
  help: string;
}

export interface Finding {
  id: string;
  severity: Severity;
  pillar: string;
  status: Status;
  bps: string[];
  title: string;
  what?: string;
  fix: string;
  note?: string; // what was done, or why it is still open
}

export const project = {
  name: "Strands Decider",
  tagline: "A hosted provider for Strands Decider models",
  region: "ap-south-1 (Mumbai)",
  model: "strands-decider-2B",
  repo: "https://github.com/Poobalan1210/strands-decider-microvms",
  site: "https://d3icqfxjp9q43w.cloudfront.net/",
  video: "https://youtu.be/lHJs-PfKZ5c",
  defaultUrl: "",
};

// A file in the repository, as a GitHub link.
export const repoFile = (path: string) => `${project.repo}/blob/main/${path}`;

// How the review was run.
export const reviewRun = {
  agent: "Claude Code",
  prompt: "Use the aws-well-architected-review skill from the Agent Toolkit to review this project (infra/router.yaml, router/, microvm/, scripts/mvm.py).",
  reports: [
    { label: "Review 1 report", path: "review/before.md" },
    { label: "Review 2 report", path: "review/after.md" },
    { label: "Fix log with evidence", path: "review/fixes.md" },
  ],
};

// The one recommendation implemented first and measured before and after.
export const chosen = {
  recommendation: {
    id: "PERF02-BP03",
    title: "Configure and right-size compute resources",
    finding: "H4 · High · Performance Efficiency",
    quote: "Teams add instances to absorb high CPU load without profiling for avoidable software overhead.",
  },
  why: [
    "It affects every request from every user, not one edge case.",
    "It touches three pillars at once: performance, cost and sustainability.",
    "It is measurable with the project's own load test: latency, memory and cost per 1,000 decisions.",
    "It is a two-way door: one setting, reversible in one deploy.",
  ],
  changes: [
    { file: "microvm/Dockerfile", what: "ENV DECIDER_PRECISION=bf16 (was fp32)" },
    { file: "microvm/app.py", what: "Keeps the checkpoint's bf16 weights instead of upcasting them to fp32 on CPU; /info reports memory, CPU time and precision" },
    { file: "scripts/mvm.py", what: "loadtest estimates cost per 1k decisions from Lambda MicroVM baseline-plus-consumption pricing" },
  ],
  // What the change uncovered afterwards, told as it happened.
  aftermath: [
    { title: "MicroVMs started to stop answering",
      text: "After the switch, a pool MicroVM would sometimes report RUNNING but not answer. Self-healing (M11) replaced it, so callers got slow answers instead of errors: 5 replacements on 2026-11-30." },
    { title: "Reproduced on a test MicroVM",
      text: "After 3 to 5 idle minutes the process's memory fell from 3.5 GB to 1-2 GB, and the next request took 15-19 s instead of 2 s. The one after it was normal again." },
    { title: "The cause in the code",
      text: "In bf16 the checkpoint's dtype already matches, so the weights stay memory-mapped from the files on disk. The kernel can drop those pages when idle and must read them back. In fp32 the upcast had made private copies as a side effect." },
    { title: "The fix, now live",
      text: "Images v7 and v8 copy the weights into private memory at load. Memory now holds at 4.6 GB through every idle gap, and most first requests after idle take about 2 s instead of 15-19 s. The pool runs v8, moved there only after its answers and idle behaviour were checked." },
    { title: "What is still open",
      text: "About 1 in 7 first requests after idle is still slow (8-18 s). New counters show it waits on disk (iowait 20 s, steal 0) while doing the same CPU work, so it is slow reads, likely of library code dropped while idle. Not yet fixed." },
  ],
};

export const results = {
  beforeLabel: "fp32",
  afterLabel: "bf16",
  method:
    "python scripts/mvm.py loadtest --clients 6 --requests 6 on the live endpoint, same region, pool and settings; median of 3 runs each (review/baseline.txt, review/after.txt). Cost is an estimate from Lambda MicroVM baseline-plus-consumption pricing.",
  caveats: [
    "The fp32 pool ran on one Graviton3 and one Graviton4 MicroVM; the bf16 pool ran on two Graviton4. Part of the latency gain may come from the newer chip. Memory does not depend on the chip.",
    "Answers are unchanged: on the same validation request fp32 and bf16 differ by at most 0.006 in any probability (urgent 0.858 vs 0.857, billing 0.773 vs 0.779).",
    "Both pools had one run with a ~75 s outlier request. In bf16, weights dropped from memory while idle explain slow first requests (see \"What the fix uncovered\"), but fp32 had one too, so not every outlier is explained yet.",
    "These runs predate the per-key limit (H2). Today the same 6 clients on one key mostly get 429s; run 2 clients per key.",
  ],
  metrics: [
    { key: "p50", label: "p50 round trip", unit: "ms", digits: 0, lowerIsBetter: true, before: 7678, after: 3687,
      help: "Half of all requests finished faster than this." },
    { key: "p90", label: "p90 round trip", unit: "ms", digits: 0, lowerIsBetter: true, before: 9508, after: 5109,
      help: "9 in 10 requests finished faster: what a busy workshop feels like." },
    { key: "rss", label: "Model memory", unit: "GB", digits: 1, lowerIsBetter: true, before: 8.7, after: 4.0,
      help: "Memory the model process holds. Above the 4 GB baseline it is billed while in use." },
    { key: "cost", label: "Cost per 1k decisions", unit: "$", digits: 3, prefix: true, lowerIsBetter: true, before: 0.629, after: 0.202,
      help: "Estimated AWS compute cost to answer 1,000 requests." },
  ] as Metric[],
};

export interface Change {
  finding: string;      // finding id, in that round's numbering
  round: 1 | 2;         // which review's finding it answers
  title: string;        // what we did
  detail: string;
  evidence: string;     // where to verify it
  status: Status;
}

// Review 1 (review/before.md), 2026-11-29: 6 High, 18 Medium, 16 Low. Status as of today.
const findings1: Finding[] = [
  { id: "H1", severity: "High", pillar: "Security", status: "open", bps: ["SEC02-BP02", "SEC02-BP04", "FND02-BP03", "FND02-BP05"],
    title: "Deploys use an administrator IAM user with long-term access keys",
    what: "Every deploy ran from a laptop with a static admin key. A leaked key would expose the whole AWS account.",
    fix: "IAM Identity Center with a deploy-only permission set; deactivate the admin keys.",
    note: "Still open; it is review 2's H1. It needs the account owner (MFA, Identity Center)." },
  { id: "H2", severity: "High", pillar: "Reliability", status: "fixed", bps: ["REL05-BP02", "REL10-BP03", "COST08-BP02", "REL05-BP04"],
    title: "No per-key throttle: one key can take the whole pool",
    what: "All keys share one queue and two MicroVMs. One busy client can make everyone else wait or get 429.",
    fix: "Per-key in-flight cap in DynamoDB, returning 429 before the shared queue fills.",
    note: "Each key may have 2 requests in flight. Noisy-neighbour test: the quiet key's p90 went from 7.7-68 s to 3.0 s." },
  { id: "H3", severity: "High", pillar: "Operational Excellence", status: "fixed", bps: ["OPS06-BP01", "REL06-BP03", "REL11-BP01", "REL11-BP06"],
    title: "No alarms or notifications anywhere",
    what: "Errors, throttles and failed launches only reached the logs. Nobody was told when the endpoint broke.",
    fix: "SNS topic plus CloudWatch alarms (errors, throttles, 5xx, launch failures, p90) in router.yaml.",
    note: "7 alarms; they fired on their own during a real outage two hours later." },
  { id: "H4", severity: "High", pillar: "Performance Efficiency", status: "fixed", bps: ["PERF02-BP03", "SUS03-BP01", "SUS03-BP03", "SUS02-BP03"],
    title: "Model served in fp32 (~9 GB) on a 4 GB baseline",
    what: "The model was kept in 32-bit floats, twice the memory of its bf16 weights, on Graviton CPUs that support bf16.",
    fix: "Serve in bf16 and measure latency, memory and cost per 1k decisions before and after.",
    note: "Memory 8.7 → 4.0 GB, p50 −52%, cost per 1k −68%. See The fix for what it uncovered." },
  { id: "H5", severity: "High", pillar: "Reliability", status: "fixed", bps: ["REL09-BP01", "REL09-BP03", "REL09-BP04", "SEC08-BP04"],
    title: "API key table has no backup or retain policy",
    what: "A stack delete or bad template change would erase every community API key with no way back.",
    fix: "Point-in-time recovery and DeletionPolicy: Retain on the table, plus one restore test.",
    note: "PITR on (35 days); a restore to a new table returned every key with identical hashes." },
  { id: "H6", severity: "High", pillar: "Operational Excellence", status: "fixed", bps: ["OPS03-BP01", "OPS03-BP02", "SEC11-BP03", "SEC11-BP05"],
    title: "No version control, pipeline, tests or code review",
    what: "Code and deploys lived on one laptop. A lost machine meant a lost source of truth.",
    fix: "Git and a public GitHub repo, then CI with tests, linting and an OIDC deploy role.",
    note: "Public repo; CI runs 33 tests, cfn-lint and security scans. Deploys from CI are still open (review 2 M3)." },
  { id: "M1", severity: "Medium", pillar: "Security", status: "fixed", bps: ["SEC02-BP03", "SEC02-BP05"], title: "API keys never expire and have no last-used record",
    fix: "Add expiry and last-used to key records.", note: "Keys expire after 90 days; the router records last use; keys rotate with a grace period." },
  { id: "M2", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC05-BP03", "REL02-BP01"], title: "Public URL with no CloudFront or WAF, CORS *",
    fix: "CloudFront plus AWS WAF with a per-IP rate rule." },
  { id: "M3", severity: "Medium", pillar: "Security", status: "fixed", bps: ["SEC05-BP01"], title: "Pool MicroVMs launched with ALL_INGRESS",
    fix: "Use a narrower ingress connector.", note: "Pool MicroVMs now launch with HTTP_INGRESS only (no shell access)." },
  { id: "M4", severity: "Medium", pillar: "Security", status: "in-progress", bps: ["SEC04-BP01", "SEC04-BP02"], title: "Rejected requests and source IPs not logged",
    fix: "Log 401/404/429 with source IP; add metric filters.", note: "429s and expired keys are logged and counted; unknown keys and source IPs are not yet." },
  { id: "M5", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP05"], title: "Bucket, roles and log group created outside IaC",
    fix: "Move them into CloudFormation." },
  { id: "M6", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP01"], title: "Experiments and production share one account",
    fix: "Separate sandbox account or image." },
  { id: "M7", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP06", "SEC02-BP01"], title: "No threat model or principal inventory",
    fix: "One-page STRIDE threat model." },
  { id: "M8", severity: "Medium", pillar: "Security", status: "fixed", bps: ["SEC06-BP01", "OPS03-BP05"], title: "Dependencies never scanned; no scheduled rebuild",
    fix: "pip-audit in CI and a monthly rebuild.", note: "pip-audit, bandit and gitleaks in CI; Dependabot weekly. The image moved to torch 2.13: 20 known advisories → 0." },
  { id: "M9", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC07-BP01"], title: "No data classification or acceptable-use statement",
    fix: "Publish a short data policy." },
  { id: "M10", severity: "Medium", pillar: "Security", status: "fixed", bps: ["SEC10-BP03"], title: "No incident playbooks",
    fix: "Playbooks for leaked key, abusive caller, cost spike.", note: "docs/playbooks.md covers every alarm, a leaked key and a flood; each alarm links its section." },
  { id: "M11", severity: "Medium", pillar: "Reliability", status: "fixed", bps: ["REL07-BP02", "REL11-BP02", "REL11-BP04", "REL11-BP05"], title: "Health judged by MicroVM state; single base MicroVM",
    fix: "Probe /health in maintain(); MinVms 2 during events.", note: "The router probes /health and replaces a MicroVM that does not answer. Caught a real outage." },
  { id: "M12", severity: "Medium", pillar: "Reliability", status: "fixed", bps: ["REL01-BP01", "REL01-BP04"], title: "MicroVM memory quota not monitored",
    fix: "Alarm on launch-failed.", note: "launch-failed alarm; the playbook explains the quota headroom." },
  { id: "M13", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL13-BP01", "REL13-BP02"], title: "No RTO/RPO or recovery strategy",
    fix: "State objectives and document the rebuild." },
  { id: "M14", severity: "Medium", pillar: "Reliability", status: "fixed", bps: ["REL07-BP04", "REL12-BP03", "PERF05-BP02", "REL08-BP02"], title: "Load tests have no pass/fail targets",
    fix: "KPI gates in loadtest.", note: "loadtest fails when p90 > 8 s, cost > $0.30 per 1k, or success < 99%." },
  { id: "M15", severity: "Medium", pillar: "Operational Excellence", status: "in-progress", bps: ["OPS01-BP01", "OPS02-BP02", "REL06-BP01", "PERF05-BP01"], title: "No metrics, dashboard or canary",
    fix: "Metrics, CloudWatch dashboard, Synthetics canary.", note: "Metrics, dashboard and X-Ray tracing are live. The canary is not built: every probe would wake a suspended MicroVM (an estimated $30-60 a month)." },
  { id: "M16", severity: "Medium", pillar: "Performance Efficiency", status: "fixed", bps: ["PERF01-BP01", "PERF01-BP03", "PERF01-BP04", "OPS02-BP01"], title: "No quantified performance targets",
    fix: "Write 2-3 measurable targets.", note: "p90, cost per 1k and success-rate targets, enforced by loadtest." },
  { id: "M17", severity: "Medium", pillar: "Operational Excellence", status: "in-progress", bps: ["OPS04-BP01", "OPS04-BP02", "REL08-BP01"], title: "Router deploys hit all traffic at once, no rollback",
    fix: "Version, alias, smoke test and rollback command.", note: "New images no longer go live on their own: the pool is pinned to a checked version. The router itself still deploys all at once." },
  { id: "M18", severity: "Medium", pillar: "Cost Optimization", status: "fixed", bps: ["COST06-BP01"], title: "Cost model covered MicroVM compute only",
    fix: "Cost per 1k decisions printed by loadtest.", note: "Includes the router Lambda as well as MicroVM baseline and above-baseline use." },
  { id: "L1", severity: "Low", pillar: "Security", status: "open", bps: ["SEC03-BP01", "SEC03-BP03"], title: "Lambda trust policies lack aws:SourceAccount; no Access Analyzer", fix: "Add SourceAccount/SourceArn conditions; enable IAM Access Analyzer." },
  { id: "L2", severity: "Low", pillar: "Security", status: "open", bps: ["SEC09-BP02", "SEC08-BP03"], title: "Artifact bucket has no TLS-only policy", fix: "Deny aws:SecureTransport=false; add Config rules." },
  { id: "L3", severity: "Low", pillar: "Security", status: "open", bps: ["SEC09-BP03"], title: "Keys are issued per team, not per person or app", fix: "Issue one key per person or app." },
  { id: "L4", severity: "Low", pillar: "Security", status: "in-progress", bps: ["SEC05-BP02", "SEC05-BP04"], title: "MicroVMs keep internet egress; no template checks", fix: "Drop egress if supported; run cfn-guard in CI.",
    note: "Ingress narrowed. Lambda MicroVMs have no documented no-egress option; it needs a VPC egress connector." },
  { id: "L5", severity: "Low", pillar: "Security", status: "open", bps: ["SEC06-BP02", "SEC06-BP04", "SEC11-BP06", "OPS04-BP03"], title: "Unhashed locks, tag-pinned base image, no signing", fix: "Hashed locks, base image pinned by digest, monthly rebuild." },
  { id: "L6", severity: "Low", pillar: "Security", status: "in-progress", bps: ["SEC11-BP02"], title: "No written secure-coding guideline", fix: "Adopt OWASP API Top 10; run bandit/semgrep in CI.", note: "bandit runs in CI; no written guideline yet." },
  { id: "L7", severity: "Low", pillar: "Security / Cost", status: "in-progress", bps: ["SEC07-BP02", "SEC07-BP04", "COST03-BP01", "SUS04-BP01"], title: "Artifacts kept forever; keys never expire", fix: "S3 lifecycle rule and a key TTL.", note: "Keys expire; no S3 lifecycle rule yet." },
  { id: "L8", severity: "Low", pillar: "Reliability", status: "in-progress", bps: ["REL05-BP01", "REL05-BP03", "REL05-BP05", "REL05-BP07"], title: "Degraded paths untested; default botocore timeouts", fix: "Failure tests, short timeouts, documented levers.", note: "Failure paths have tests and the levers are in the playbooks; botocore timeouts unchanged." },
  { id: "L9", severity: "Low", pillar: "Reliability", status: "fixed", bps: ["REL01-BP06"], title: "Quota headroom for replacements not documented", fix: "Keep the memory quota at least (MaxVms + 1) x 4 GB.", note: "Documented in the launch-failed playbook." },
  { id: "L10", severity: "Low", pillar: "Ops / Reliability", status: "in-progress", bps: ["REL06-BP04", "REL06-BP05", "REL06-BP07", "OPS01-BP03"], title: "7-day logs, no request id or tracing, no saved queries", fix: "30-90 day retention, request id, Logs Insights queries.", note: "30-day retention, X-Ray tracing and 3 saved queries; no request id across router and MicroVM yet." },
  { id: "L11", severity: "Low", pillar: "Reliability", status: "open", bps: ["REL07-BP01", "REL08-BP04"], title: "Imperative resources drift outside IaC", fix: "Same change as M5." },
  { id: "L12", severity: "Low", pillar: "Reliability", status: "open", bps: ["REL13-BP05"], title: "Rebuild-from-scratch path untested", fix: "One timed rebuild into a second region." },
  { id: "L13", severity: "Low", pillar: "Operational Excellence", status: "in-progress", bps: ["OPS03-BP04", "OPS05-BP01", "OPS06-BP02", "OPS07-BP02"], title: "Manual trigger, no runbooks, no tests for maintain()", fix: "Deploy from CI, runbooks, tests.", note: "Runbooks and maintain() tests exist; deploys are still manual." },
  { id: "L14", severity: "Low", pillar: "Performance Efficiency", status: "in-progress", bps: ["PERF01-BP02", "PERF03-BP03", "PERF04-BP01", "PERF05-BP04"], title: "No ADRs, no DynamoDB timing, new TLS per request, no update cadence", fix: "Connection reuse, DynamoDB timing, Dependabot, ADRs.", note: "Dependabot weekly; the rest is open." },
  { id: "L15", severity: "Low", pillar: "Cost Optimization", status: "in-progress", bps: ["COST01-BP02", "COST02-BP01", "COST05-BP01", "COST09-BP01"], title: "One tag only; no cost target or review cadence", fix: "More tags, a monthly ceiling, quarterly review.", note: "A cost-per-1k target is enforced by loadtest; tags and review cadence are open." },
  { id: "L16", severity: "Low", pillar: "Sustainability", status: "open", bps: ["SUS01-BP01", "SUS01-BP02", "SUS02-BP01", "SUS04-BP02"], title: "No resource-per-decision metric; region carbon not weighed", fix: "Report MicroVM GB-s per 1k decisions; record the region decision." },
];

// Review 2 (review/after.md), 2026-11-30, after the first fixes: 1 High, 15 Medium, 16 Low.
// Its numbering is its own. Status as of today.
const findings2: Finding[] = [
  { id: "H1", severity: "High", pillar: "Security", status: "open", bps: ["FND02-BP02", "SEC02-BP02", "SEC02-BP05"],
    title: "Administrator access uses long-term IAM credentials without MFA",
    what: "The IAM user that runs deploys has a console password and no MFA, in the organization's management account; its long-lived key runs every deploy.",
    fix: "Today: MFA, a password policy, deactivate unused keys. Next: IAM Identity Center and delete the IAM user keys.",
    note: "Needs the account owner; not something the code can fix." },
  { id: "M1", severity: "Medium", pillar: "Security", status: "open", bps: ["FND01-BP01", "FND01-BP03", "SEC01-BP01"], title: "Workload runs in the organization's management account", fix: "A workload account under a Workloads OU, with a deny-list SCP." },
  { id: "M2", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC04-BP01", "SEC04-BP02", "FND05-BP03"], title: "No audit trail beyond 90 days and no threat detection", fix: "Multi-Region CloudTrail to an Object Lock bucket; GuardDuty to the alarm topic." },
  { id: "M3", severity: "Medium", pillar: "Operational Excellence", status: "open", bps: ["OPS03-BP01", "REL08-BP01", "SEC11-BP05"], title: "Deploys run by hand from a laptop, not gated by CI or rollback", fix: "Branch protection; a GitHub OIDC deploy job with smoke test and rollback." },
  { id: "M4", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL02-BP01", "REL05-BP02", "SEC05-BP03"], title: "Public API has no edge protection against floods", fix: "CloudFront plus AWS WAF managed and rate-based rules." },
  { id: "M5", severity: "Medium", pillar: "Security", status: "in-progress", bps: ["SEC05-BP01", "SEC05-BP02"], title: "MicroVMs keep internet ingress and egress they do not need",
    fix: "Launch pool MicroVMs without the internet connectors.", note: "Ingress: HTTP only (shell removed), verified on a new MicroVM. Egress: no documented off switch; needs a VPC egress connector." },
  { id: "M6", severity: "Medium", pillar: "Operational Excellence", status: "in-progress", bps: ["OPS01-BP02", "REL06-BP01", "PERF05-BP01"], title: "No user-experience metrics, canary, tracing or dashboard",
    fix: "Canary, metrics, tracing, one dashboard.", note: "Decisions, 429 and p50/p90 latency metrics, a dashboard and X-Ray tracing are live. Canary deferred on cost." },
  { id: "M7", severity: "Medium", pillar: "Performance Efficiency", status: "fixed", bps: ["PERF01-BP01", "PERF05-BP02", "REL07-BP04"], title: "No performance SLO and no known breaking point",
    fix: "p90 and cost targets; loadtest fails on a miss.", note: "Targets enforced. The latest run passed p90 (4.4 s) and missed cost on Graviton3 ($0.38 vs $0.30)." },
  { id: "M8", severity: "Medium", pillar: "Security", status: "fixed", bps: ["SEC10-BP03", "OPS05-BP02", "REL12-BP01"], title: "No incident response plan or playbooks",
    fix: "Playbooks linked from every alarm.", note: "docs/playbooks.md; 7 of 7 alarms link their section." },
  { id: "M9", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL09-BP02", "REL09-BP05"], title: "Backups share the production account; restores not scheduled", fix: "DeletionProtection, AWS Backup with Vault Lock, monthly restore test." },
  { id: "M10", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL11-BP05", "REL05-BP01"], title: "Recovery from a lost MicroVM waits on a new launch", fix: "MinVms 2 during scheduled events." },
  { id: "M11", severity: "Medium", pillar: "Security", status: "fixed", bps: ["SEC11-BP03", "SEC06-BP01", "OPS03-BP05"], title: "No dependency or code security scanning in CI",
    fix: "pip-audit, bandit, gitleaks, Dependabot.", note: "All four run. The image moved to torch 2.13.0: 20 known advisories → 0, with answers within 0.0009." },
  { id: "M12", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP06"], title: "No threat model", fix: "One-page STRIDE model linked to mitigations." },
  { id: "M13", severity: "Medium", pillar: "Security", status: "fixed", bps: ["SEC02-BP03", "SEC02-BP04"], title: "Caller API keys never expire or rotate",
    fix: "expires_at, last_used and a reissue path.", note: "An expired key got 401 3 of 3 times on the live URL. Keys issued before the change still need an expiry set." },
  { id: "M14", severity: "Medium", pillar: "Security", status: "open", bps: ["FND01-BP02"], title: "Account alternate contacts are unset", fix: "Set security, billing and operations contacts." },
  { id: "M15", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL07-BP01"], title: "Some supporting resources sit outside CloudFormation", fix: "Move them into a third stack; run drift detection." },
  { id: "L1", severity: "Low", pillar: "Reliability", status: "open", bps: ["REL01-BP01", "REL01-BP04"], title: "Quotas alarmed only after a launch fails", fix: "Publish MicroVM memory in use; alarm at 75% of the quota." },
  { id: "L2", severity: "Low", pillar: "Reliability", status: "open", bps: ["REL13-BP01", "REL13-BP02"], title: "Recovery objectives and DR plan not written down", fix: "State RTO/RPO and the rebuild order." },
  { id: "L3", severity: "Low", pillar: "Reliability", status: "fixed", bps: ["REL06-BP02", "REL06-BP04", "FND05-BP04"], title: "Logs kept 7 days; monitoring reviewed only after incidents",
    fix: "30-90 day retention and saved Logs Insights queries.", note: "30 days on both log groups; 3 saved queries, which found a replacement during testing." },
  { id: "L4", severity: "Low", pillar: "Reliability", status: "open", bps: ["REL08-BP03", "REL12-BP04"], title: "Resilience tests are one-off", fix: "A scripted MicroVM-termination experiment; quarterly game day." },
  { id: "L5", severity: "Low", pillar: "Reliability", status: "in-progress", bps: ["REL08-BP04", "OPS04-BP03"], title: "New versions take all traffic at once",
    fix: "Versions behind an alias with a canary shift.", note: "New images no longer go live on their own: the pool is pinned to a checked version." },
  { id: "L6", severity: "Low", pillar: "Cost Optimization", status: "open", bps: ["COST01-BP03", "COST03-BP01"], title: "One tag key; no cost data exports", fix: "Owner and Environment tags; activate cost allocation tags." },
  { id: "L7", severity: "Low", pillar: "Cost Optimization", status: "in-progress", bps: ["COST01-BP01", "COST05-BP01"], title: "Cost targets, anomaly detection and review cadence missing",
    fix: "Cost target, Cost Anomaly Detection, monthly review.", note: "A cost-per-1k target is enforced by loadtest; the rest is open." },
  { id: "L8", severity: "Low", pillar: "Cost Optimization", status: "open", bps: ["COST04-BP01", "COST04-BP02"], title: "Data transfer not modeled", fix: "Add response bytes x egress rate to the cost estimate." },
  { id: "L9", severity: "Low", pillar: "Performance Efficiency", status: "open", bps: ["PERF04-BP01", "PERF04-BP02"], title: "Network latency not measured per hop", fix: "Log router-to-MicroVM time separately." },
  { id: "L10", severity: "Low", pillar: "Sustainability", status: "open", bps: ["SUS01-BP02", "SUS01-BP03"], title: "No emissions view; Region chosen without carbon data", fix: "Record the Region trade-off." },
  { id: "L11", severity: "Low", pillar: "Security", status: "open", bps: ["SEC07-BP01", "SEC08-BP02"], title: "Data classification and key standards implicit", fix: "A data and key table in the README." },
  { id: "L12", severity: "Low", pillar: "Security", status: "in-progress", bps: ["SEC06-BP02", "SEC11-BP06"], title: "Pipeline and image hygiene", fix: "Pin actions to SHAs, cfn-guard rules, monthly image rebuild.", note: "Dependabot keeps actions and packages current; SHAs and cfn-guard are open." },
  { id: "L13", severity: "Low", pillar: "Security", status: "open", bps: ["SEC03-BP01", "SEC03-BP03"], title: "Permissions not analysed; no data perimeter", fix: "IAM Access Analyzer unused-access analyzer." },
  { id: "L14", severity: "Low", pillar: "Operational Excellence", status: "in-progress", bps: ["OPS02-BP04", "OPS05-BP01", "SEC10-BP05"], title: "Operational docs and runbooks thin", fix: "A docs index with owners and dates.", note: "docs/playbooks.md exists; no docs index yet." },
  { id: "L15", severity: "Low", pillar: "Cloud Foundations", status: "open", bps: ["FND03-BP03", "FND04-BP02"], title: "Foundation services absent for a single account", fix: "Revisit after the account split." },
  { id: "L16", severity: "Low", pillar: "Reliability / Performance / Cost", status: "open", bps: ["REL05-BP03", "PERF01-BP02", "COST08-BP01"], title: "Smaller design refinements (18 practices)", fix: "See each ledger row's recommendation." },
];

export const review = {
  skill: "AWS Agent Toolkit Well-Architected Review skill",
  date: "2026-11-29",
  statusDate: "2026-11-30",
  bpsRead: 261,
  maturity: 3,
  totals: { implemented: 44, partial: 99, notImplemented: 27, notApplicable: 17, cannotDetermine: 29 },
  severity: {
    before: { Critical: 0, High: 6, Medium: 18, Low: 16 } as Record<Severity, number>,
    after: { Critical: 0, High: 1, Medium: 15, Low: 16 } as Record<Severity, number> | null,
  },
  // Second run of the skill (review/after.md).
  rerun: {
    date: "2026-11-30" as string | null,
    maturity: 3 as number | null,
    // Workload pillars only (216 BPs), same basis as `totals` above. Gap risk rows: High 9 -> 1.
    totals: { implemented: 56, partial: 115, notImplemented: 28, notApplicable: 9, cannotDetermine: 8 } as { implemented: number; partial: number; notImplemented: number; notApplicable: number; cannotDetermine: number } | null,
  },
  pillars: [
    { name: "Operational Excellence", short: "OPS", score: 2, scoreAfter: 3 as number | null, strength: "All operations scripted in one CLI", gap: "No alarms, no version control or pipeline, no KPIs" },
    { name: "Security", short: "SEC", score: 3, scoreAfter: 3 as number | null, strength: "Managed stack, scoped roles, hashed keys, encryption by default", gap: "Long-term admin keys for deploys; keys never expire; no WAF" },
    { name: "Reliability", short: "REL", score: 3, scoreAfter: 3 as number | null, strength: "Stateless router, self-healing pool, conditional writes", gap: "No backup of the key table, no alarms, no per-key throttle" },
    { name: "Performance Efficiency", short: "PERF", score: 3, scoreAfter: 4 as number | null, strength: "Snapshot warm start, caching, Graviton", gap: "fp32 model on a 4 GB baseline; no performance KPIs" },
    { name: "Cost Optimization", short: "COST", score: 4, scoreAfter: 4 as number | null, strength: "Pay-per-use everywhere, idle suspend, Graviton", gap: "Cost model covered MicroVM compute only" },
    { name: "Sustainability", short: "SUS", score: 3, scoreAfter: 4 as number | null, strength: "Graviton, idle suspend, weights next to compute", gap: "fp32 precision, no resource-per-decision metric" },
  ],
  // What we changed because of each review, tied to its findings.
  changes: [
    { round: 1, finding: "H4", status: "fixed", title: "Serve the model in bf16 instead of fp32",
      detail: "Memory 8.7 → 4.0 GB, p50 −52%, est. cost per 1k decisions −68%, answers unchanged.",
      evidence: "microvm/Dockerfile, microvm/app.py · review/baseline.txt vs review/after.txt" },
    { round: 1, finding: "H2", status: "fixed", title: "One API key can no longer starve the others",
      detail: "Each key may have 2 requests in flight. Noisy-neighbour test (8 flooding clients): the quiet key's p50 5.3 → 1.4 s, p90 7.7 → 3.0 s.",
      evidence: "router/router.py (claim_slot) · review/fairness.txt" },
    { round: 1, finding: "H5", status: "fixed", title: "API key table backed up and protected",
      detail: "Point-in-time recovery on (35 days), DeletionPolicy and UpdateReplacePolicy Retain. A restore to a new table returned every key.",
      evidence: "infra/router.yaml (PoolTable) · review/fixes.md" },
    { round: 1, finding: "H3", status: "fixed", title: "Alarms and notifications",
      detail: "SNS topic plus 7 CloudWatch alarms: 5xx, router exceptions, Lambda errors, throttles, failed launches, lost MicroVMs, slow p90.",
      evidence: "infra/router.yaml (alarms section) · review/fixes.md" },
    { round: 1, finding: "M11", status: "fixed", title: "Self-healing: replace a MicroVM that stops answering",
      detail: "The router probes /health and replaces a MicroVM that does not answer; the request that found a dead one still got a 200 in 13.6 s.",
      evidence: "router/router.py (healthy, replace_unhealthy) · microvm/app.py (/health) · review/fixes.md" },
    { round: 1, finding: "H6", status: "fixed", title: "Version control, tests and CI",
      detail: "Public GitHub repo. GitHub Actions runs the tests, cfn-lint and the website build on every push.",
      evidence: ".github/workflows/ci.yml · router/tests · microvm/tests" },
    { round: 1, finding: "M12", status: "fixed", title: "Failed launches alarm; cost per 1k decisions measured (M18)",
      detail: "Launch failures raise an alarm; every load test estimates cost per 1k decisions.",
      evidence: "infra/router.yaml (LaunchFailedAlarm) · scripts/mvm.py (estimate_cost)" },
    { round: 2, finding: "M7", status: "fixed", title: "Load tests pass or fail against targets",
      detail: "p90 ≤ 8 s, cost ≤ $0.30 per 1k, success ≥ 99%; loadtest exits non-zero on a miss.",
      evidence: "scripts/mvm.py (cmd_loadtest)" },
    { round: 2, finding: "M13", status: "fixed", title: "API keys expire, rotate and record last use",
      detail: "90-day expiry by default, `keys rotate` with a grace period; an expired key gets a clear 401.",
      evidence: "router/router.py (authenticate) · router/tests/test_api_keys.py" },
    { round: 2, finding: "M8", status: "fixed", title: "Playbooks linked from every alarm",
      detail: "5xx, exceptions, launch-failed, lost MicroVM, Lambda errors, throttles, slow, leaked key, flood.",
      evidence: "docs/playbooks.md · infra/router.yaml (AlarmDescription)" },
    { round: 2, finding: "M11", status: "fixed", title: "Security scanning in CI; image dependencies patched",
      detail: "pip-audit, bandit, gitleaks, Dependabot. torch 2.7.1 → 2.13.0 plus 4 packages: 20 known advisories → 0, answers within 0.0009.",
      evidence: ".github/workflows/ci.yml · microvm/Dockerfile · microvm/requirements.txt" },
    { round: 2, finding: "L3", status: "fixed", title: "30-day logs and saved investigation queries",
      detail: "Both log groups at 30 days; queries for failed requests, pool events and latency by caller.",
      evidence: "infra/router.yaml (QueryDefinitions)" },
    { round: 2, finding: "M6", status: "in-progress", title: "Metrics, dashboard and tracing",
      detail: "Decisions served, 429s and p50/p90 latency; a CloudWatch dashboard; X-Ray on the router. The canary is deferred on cost.",
      evidence: "infra/router.yaml (Dashboard, metric filters)" },
    { round: 2, finding: "M5", status: "in-progress", title: "Pool MicroVMs accept HTTP only",
      detail: "Shell ingress removed. Egress is still the default internet path.",
      evidence: "scripts/mvm.py (http_ingress)" },
    { round: 2, finding: "L5", status: "in-progress", title: "New images are checked before the pool uses them",
      detail: "The router launches a pinned image version; a new build goes live only when the pin moves.",
      evidence: "router/router.py (IMAGE_VERSION) · infra/router.yaml (ImageVersion)" },
  ] as Change[],
  findings1,
  findings2,
};

export const examples = [
  "Help! My payouts have been failing for 3 days!",
  "Hi, could you send me a quote for 50 seats on the annual plan?",
  "The shoes I bought at your Madurai store fell apart after one week. Third time. I'm done.",
  "Just wanted to say thanks, the refund arrived this morning.",
];
