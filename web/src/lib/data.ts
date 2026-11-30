// Site content. Update `results` only with measured numbers; leave null until measured.

export type Severity = "Critical" | "High" | "Medium" | "Low";
export type Status = "open" | "in-progress" | "fixed";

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
}

export const project = {
  name: "Strands Decider",
  tagline: "A free, shared decision model for community builders",
  audience: "AWS User Group Madurai",
  region: "ap-south-1 (Mumbai)",
  model: "strands-decider-2B",
  repo: "https://github.com/Poobalan1210/strands-decider-microvms",
  site: "https://d3icqfxjp9q43w.cloudfront.net/",
  defaultUrl: "",
};

// Everything the hackathon submission asks for, in one place.
export const hackathon = {
  name: "Let the Agent Review you",
  host: "AWS Builder Center",
  url: "https://builder.aws.com/build/hackathons/7a94862a-95ea-37c2-9644-710d158a1316",
  videoUrl: "", // the ≤3 minute video, once uploaded
  repoUrl: "https://github.com/Poobalan1210/strands-decider-microvms",
  agent: "Claude Code",
  prompt: "Use the aws-well-architected-review skill from the Agent Toolkit to review this project (infra/router.yaml, router/, microvm/, scripts/mvm.py).",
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
};

export const results = {
  beforeLabel: "fp32",
  afterLabel: "bf16",
  method:
    "python scripts/mvm.py loadtest --clients 6 --requests 6 on the live endpoint, same region, pool and settings; median of 3 runs each (review/baseline.txt, review/after.txt). Cost is an estimate from Lambda MicroVM baseline-plus-consumption pricing.",
  caveats: [
    "The fp32 pool ran on one Graviton3 and one Graviton4 MicroVM; the bf16 pool ran on two Graviton4. Part of the latency gain may come from the newer chip. Memory does not depend on the chip.",
    "Answers are unchanged: on the same validation request fp32 and bf16 differ by at most 0.006 in any probability (urgent 0.858 vs 0.857, billing 0.773 vs 0.779).",
    "Both pools had one run with a ~75 s outlier request, before and after the change; its cause is not yet known.",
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
  finding: string;      // finding id
  title: string;        // what we did
  detail: string;
  evidence: string;     // where to verify it
  status: Status;
}

export const review = {
  skill: "Agent Toolkit Well-Architected Review skill",
  date: "2026-11-29",
  bpsRead: 261,
  maturity: 3,
  totals: { implemented: 44, partial: 99, notImplemented: 27, notApplicable: 17, cannotDetermine: 29 },
  severity: {
    before: { Critical: 0, High: 6, Medium: 18, Low: 16 } as Record<Severity, number>,
    after: { Critical: 0, High: 1, Medium: 15, Low: 16 } as Record<Severity, number> | null, // review/after.md findings; the one High is review-1 H1 (admin IAM credentials), still open
  },
  // Second run of the skill (review/after.md). Null until it has run.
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
  // What we changed because of the review, tied to findings.
  changes: [
    { finding: "H4", status: "fixed", title: "Serve the model in bf16 instead of fp32",
      detail: "Memory 8.7 → 4.0 GB, p50 −52%, est. cost per 1k decisions −68%, answers unchanged.",
      evidence: "microvm/Dockerfile, microvm/app.py · review/baseline.txt vs review/after.txt" },
    { finding: "H2", status: "fixed", title: "One API key can no longer starve the others",
      detail: "Each key may have 2 requests in flight. Noisy-neighbour test (8 flooding clients): the quiet key's p50 5.3 → 1.4 s, p90 7.7 → 3.0 s.",
      evidence: "router/router.py (claim_slot) · review/fairness.txt" },
    { finding: "H5", status: "fixed", title: "API key table backed up and protected",
      detail: "Point-in-time recovery on (35 days), DeletionPolicy and UpdateReplacePolicy Retain. A restore to a new table returned every key.",
      evidence: "infra/router.yaml (PoolTable) · review/fixes.md" },
    { finding: "H3", status: "fixed", title: "Alarms and notifications",
      detail: "SNS topic plus 7 CloudWatch alarms: 5xx, router exceptions, Lambda errors, throttles, failed launches, lost MicroVMs, slow p90. A forced alarm reached the topic.",
      evidence: "infra/router.yaml (alarms section) · review/fixes.md" },
    { finding: "M11", status: "fixed", title: "Self-healing: replace a MicroVM that stops answering",
      detail: "Caught live: MicroVMs said RUNNING while their model hung. The router now probes /health, the MicroVM reports itself stuck (503), and the router terminates and replaces it; the request that found a dead one still got a 200 in 13.6 s.",
      evidence: "router/router.py (healthy, replace_unhealthy) · microvm/app.py (/health, watchdog) · 21 tests · review/fixes.md" },
    { finding: "M12", status: "fixed", title: "Failed MicroVM launches alarm",
      detail: "Launch failures (often the MicroVM memory quota) now raise the launch-failed alarm instead of a log line only.",
      evidence: "infra/router.yaml (LaunchFailedAlarm)" },
    { finding: "M18", status: "fixed", title: "Cost per 1k decisions measured on every load test",
      detail: "loadtest reads MicroVM memory and CPU time and estimates cost from baseline-plus-consumption pricing.",
      evidence: "scripts/mvm.py (estimate_cost, pool_info)" },
    { finding: "H6", status: "fixed", title: "Version control, tests and CI",
      detail: "Public GitHub repo with full history. GitHub Actions runs 21 unit tests, cfn-lint and the website build on every push.",
      evidence: ".github/workflows/ci.yml · router/tests · microvm/tests" },
  ] as Change[],
  lowCount: 16,
  findings: [
    { id: "H1", severity: "High", pillar: "Security", status: "open", bps: ["SEC02-BP02", "SEC02-BP04", "FND02-BP03", "FND02-BP05"],
      title: "Deploys use an administrator IAM user with long-term access keys",
      what: "Every deploy ran from a laptop with a static admin key. A leaked key would expose the whole AWS account.",
      fix: "IAM Identity Center with a deploy-only permission set; deactivate the admin keys." },
    { id: "H2", severity: "High", pillar: "Reliability", status: "fixed", bps: ["REL05-BP02", "REL10-BP03", "COST08-BP02", "REL05-BP04"],
      title: "No per-key throttle: one key can take the whole pool",
      what: "All keys share one queue and two MicroVMs. One busy client can make everyone else wait or get 429.",
      fix: "Per-key token bucket and in-flight cap in DynamoDB, returning 429 before the shared queue fills." },
    { id: "H3", severity: "High", pillar: "Operational Excellence", status: "fixed", bps: ["OPS06-BP01", "REL06-BP03", "REL11-BP01", "REL11-BP06"],
      title: "No alarms or notifications anywhere",
      what: "Errors, throttles and failed launches only reached the logs. Nobody was told when the endpoint broke.",
      fix: "SNS topic plus CloudWatch alarms (errors, throttles, 5xx, launch failures, p90) in router.yaml." },
    { id: "H4", severity: "High", pillar: "Performance Efficiency", status: "fixed", bps: ["PERF02-BP03", "SUS03-BP01", "SUS03-BP03", "SUS02-BP03"],
      title: "Model served in fp32 (~9 GB) on a 4 GB baseline",
      what: "The model was kept in 32-bit floats, twice the memory of its bf16 weights, on Graviton CPUs that support bf16.",
      fix: "Serve in bf16 and measure latency, memory and cost per 1k decisions before and after." },
    { id: "H5", severity: "High", pillar: "Reliability", status: "fixed", bps: ["REL09-BP01", "REL09-BP03", "REL09-BP04", "SEC08-BP04"],
      title: "API key table has no backup or retain policy",
      what: "A stack delete or bad template change would erase every community API key with no way back.",
      fix: "Point-in-time recovery and DeletionPolicy: Retain on the table, plus one restore test." },
    { id: "H6", severity: "High", pillar: "Operational Excellence", status: "fixed", bps: ["OPS03-BP01", "OPS03-BP02", "SEC11-BP03", "SEC11-BP05"],
      title: "No version control, pipeline, tests or code review",
      what: "Code and deploys lived on one laptop. A lost machine meant a lost source of truth.",
      fix: "Git and a public GitHub repo, then CI with tests, linting and an OIDC deploy role." },
    { id: "M1", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC02-BP03", "SEC02-BP05"], title: "API keys never expire and have no last-used record", fix: "Add expiry and last-used to key records." },
    { id: "M2", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC05-BP03", "REL02-BP01"], title: "Public URL with no CloudFront or WAF, CORS *", fix: "CloudFront plus AWS WAF with a per-IP rate rule." },
    { id: "M3", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC05-BP01"], title: "Pool MicroVMs launched with ALL_INGRESS", fix: "Use a narrower ingress connector if available." },
    { id: "M4", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC04-BP01", "SEC04-BP02"], title: "Rejected requests and source IPs not logged", fix: "Log 401/404/429 with source IP; add metric filters." },
    { id: "M5", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP05"], title: "Bucket, roles and log group created outside IaC", fix: "Move them into CloudFormation." },
    { id: "M6", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP01"], title: "Experiments and production share one account", fix: "Separate sandbox account or image." },
    { id: "M7", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP06", "SEC02-BP01"], title: "No threat model or principal inventory", fix: "One-page STRIDE threat model." },
    { id: "M8", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC06-BP01", "OPS03-BP05"], title: "Dependencies never scanned; no scheduled rebuild", fix: "pip-audit in CI and a monthly rebuild." },
    { id: "M9", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC07-BP01"], title: "No data classification or acceptable-use statement", fix: "Publish a short data policy." },
    { id: "M10", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC10-BP03"], title: "No incident playbooks", fix: "Playbooks for leaked key, abusive caller, cost spike." },
    { id: "M11", severity: "Medium", pillar: "Reliability", status: "fixed", bps: ["REL07-BP02", "REL11-BP02", "REL11-BP04", "REL11-BP05"], title: "Health judged by MicroVM state; single base MicroVM", fix: "Probe /health in maintain(); MinVms 2 during events." },
    { id: "M12", severity: "Medium", pillar: "Reliability", status: "fixed", bps: ["REL01-BP01", "REL01-BP04"], title: "MicroVM memory quota not monitored", fix: "Alarm on launch-failed." },
    { id: "M13", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL13-BP01", "REL13-BP02"], title: "No RTO/RPO or recovery strategy", fix: "State objectives and document the rebuild." },
    { id: "M14", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL07-BP04", "REL12-BP03", "PERF05-BP02", "REL08-BP02"], title: "Load tests have no pass/fail targets", fix: "KPI gates in loadtest; stepped client counts." },
    { id: "M15", severity: "Medium", pillar: "Operational Excellence", status: "open", bps: ["OPS01-BP01", "OPS02-BP02", "REL06-BP01", "PERF05-BP01"], title: "No metrics, dashboard or canary", fix: "EMF metrics, CloudWatch dashboard, Synthetics canary." },
    { id: "M16", severity: "Medium", pillar: "Performance Efficiency", status: "open", bps: ["PERF01-BP01", "PERF01-BP03", "PERF01-BP04", "OPS02-BP01"], title: "No quantified performance targets", fix: "Write 2-3 measurable targets." },
    { id: "M17", severity: "Medium", pillar: "Operational Excellence", status: "open", bps: ["OPS04-BP01", "OPS04-BP02", "REL08-BP01"], title: "Router deploys hit all traffic at once, no rollback", fix: "Version, alias, smoke test and rollback command." },
    { id: "M18", severity: "Medium", pillar: "Cost Optimization", status: "fixed", bps: ["COST06-BP01"], title: "Cost model covered MicroVM compute only", fix: "Cost per 1k decisions now printed by loadtest." },
  ] as Finding[],
};

export const examples = [
  "Help! My payouts have been failing for 3 days!",
  "Hi, could you send me a quote for 50 seats on the annual plan?",
  "The shoes I bought at your Madurai store fell apart after one week. Third time. I'm done.",
  "Just wanted to say thanks, the refund arrived this morning.",
];
