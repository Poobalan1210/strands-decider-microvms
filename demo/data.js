// Data for the dashboard. Edit this file, not index.html, when new measurements arrive.
// Only measured numbers go into `results`; leave a value null until it is measured.
window.DECIDER_DATA = {
  project: {
    name: "Strands Decider shared endpoint",
    audience: "AWS User Group Madurai community builders",
    region: "ap-south-1 (Mumbai)",
    model: "strands-decider-2B",
    compute: "AWS Lambda MicroVMs on Graviton (arm64)",
    pool: "1 base MicroVM, bursts to 2; idle MicroVMs suspend",
    repo: "",            // public GitHub URL, once pushed
    defaultUrl: "",      // the Function URL, if you want it prefilled
  },

  results: {
    beforeLabel: "fp32",
    afterLabel: "bf16",
    status: "pending", // pending | measured
    method:
      "python scripts/mvm.py loadtest --clients 6 --requests 6 on the live endpoint, same region, pool and settings; median of 3 runs. Cost is an estimate from Lambda MicroVM baseline-plus-consumption pricing (scripts/mvm.py estimate_cost).",
    metrics: [
      { key: "p50", label: "p50 round trip", unit: "ms", digits: 0, lowerIsBetter: true, before: null, after: null,
        help: "Half of all requests finished faster than this." },
      { key: "p90", label: "p90 round trip", unit: "ms", digits: 0, lowerIsBetter: true, before: null, after: null,
        help: "9 out of 10 requests finished faster than this. This is what a busy workshop feels like." },
      { key: "rss", label: "Model memory (RSS)", unit: "GB", digits: 1, lowerIsBetter: true, before: null, after: null,
        help: "Memory the model process holds. Above the 4 GB baseline it is billed while in use." },
      { key: "cost", label: "Cost per 1k decisions", unit: "$", digits: 4, prefix: true, lowerIsBetter: true, before: null, after: null,
        help: "Estimated AWS compute cost to answer 1,000 requests." },
    ],
    runs: [], // optional: [{label: "fp32 run 1", p50: 0, p90: 0, rss: 0, cost: 0}, ...]
  },

  review: {
    skill: "Agent Toolkit Well-Architected Review skill (full mode)",
    date: "2026-11-29",
    bpsRead: 261,
    totals: { Implemented: 44, "Partially Implemented": 99, "Not Implemented": 27, "Not Applicable": 17, "Cannot Determine": 29 },
    severity: {
      before: { Critical: 0, High: 6, Medium: 18, Low: 16 },
      after: null, // fill from review/after.md
    },
    pillars: [
      { name: "Operational Excellence", score: 2, strength: "All operations scripted in one CLI", gap: "No alarms, no version control or pipeline, no KPIs" },
      { name: "Security", score: 3, strength: "Managed stack, scoped roles, hashed keys, encryption by default", gap: "Long-term admin keys for deploys; keys never expire; no WAF" },
      { name: "Reliability", score: 3, strength: "Stateless router, self-healing pool, conditional writes", gap: "No backup of the key table, no alarms, no per-key throttle" },
      { name: "Performance Efficiency", score: 3, strength: "Snapshot warm start, caching, Graviton", gap: "fp32 model on a 4 GB baseline; no performance KPIs" },
      { name: "Cost Optimization", score: 4, strength: "Pay-per-use everywhere, idle suspend, Graviton", gap: "Cost model covers MicroVM compute only" },
      { name: "Sustainability", score: 3, strength: "Graviton, idle suspend, weights next to compute", gap: "fp32 precision, no resource-per-decision metric" },
    ],
    // status: open | in-progress | fixed
    findings: [
      { id: "H1", severity: "High", pillar: "Security", status: "open", bps: ["SEC02-BP02", "SEC02-BP04", "FND02-BP03", "FND02-BP05"],
        title: "Deploys use an administrator IAM user with long-term access keys",
        what: "Every deploy runs from a laptop with a static admin key. A leaked key would expose the whole AWS account.",
        fix: "IAM Identity Center with a deploy-only permission set; deactivate the admin keys." },
      { id: "H2", severity: "High", pillar: "Reliability", status: "open", bps: ["REL05-BP02", "REL10-BP03", "COST08-BP02", "REL05-BP04"],
        title: "No per-key throttle: one key can take the whole pool",
        what: "All keys share one queue and two MicroVMs. One busy client can make everyone else wait or get 429.",
        fix: "Per-key token bucket and in-flight cap in DynamoDB, returning 429 before the shared queue fills." },
      { id: "H3", severity: "High", pillar: "Operational Excellence", status: "open", bps: ["OPS06-BP01", "REL06-BP03", "REL11-BP01", "REL11-BP06"],
        title: "No alarms or notifications anywhere",
        what: "Errors, throttles and failed launches only reach the logs. Nobody is told when the endpoint breaks.",
        fix: "SNS topic plus CloudWatch alarms (errors, throttles, 5xx, launch failures, p90) in router.yaml." },
      { id: "H4", severity: "High", pillar: "Performance Efficiency", status: "in-progress", bps: ["PERF02-BP03", "SUS03-BP01", "SUS03-BP03", "SUS02-BP03"],
        title: "Model served in fp32 (~9 GB) on a 4 GB baseline",
        what: "The model is kept in 32-bit floats, twice the memory of its bf16 weights, on a Graviton CPU that supports bf16.",
        fix: "Serve in bf16 and measure latency, memory and cost per 1k decisions before and after." },
      { id: "H5", severity: "High", pillar: "Reliability", status: "open", bps: ["REL09-BP01", "REL09-BP03", "REL09-BP04", "SEC08-BP04"],
        title: "API key table has no backup or retain policy",
        what: "A stack delete or bad template change would erase every community API key with no way back.",
        fix: "Point-in-time recovery and DeletionPolicy: Retain on the table, plus one restore test." },
      { id: "H6", severity: "High", pillar: "Operational Excellence", status: "in-progress", bps: ["OPS03-BP01", "OPS03-BP02", "SEC11-BP03", "SEC11-BP05"],
        title: "No version control, pipeline, tests or code review",
        what: "Code and deploys lived on one laptop. A lost machine meant a lost source of truth.",
        fix: "Git and a public GitHub repo, then CI with tests, linting and an OIDC deploy role." },
      { id: "M1", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC02-BP03", "SEC02-BP05"], title: "API keys never expire and have no last-used record", fix: "Add expiry and last-used to key records." },
      { id: "M2", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC05-BP03", "REL02-BP01"], title: "Public URL with no CloudFront or WAF, CORS *", fix: "CloudFront plus AWS WAF with a per-IP rate rule." },
      { id: "M3", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC05-BP01"], title: "Pool MicroVMs launched with ALL_INGRESS", fix: "Use a narrower ingress connector if available." },
      { id: "M4", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC04-BP01", "SEC04-BP02"], title: "Rejected requests and source IPs not logged", fix: "Log 401/404/429 with source IP; add metric filters." },
      { id: "M5", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP05"], title: "Bucket, roles and log group created outside IaC", fix: "Move them into CloudFormation." },
      { id: "M6", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP01"], title: "Experiments and production share one account", fix: "Separate sandbox account or image." },
      { id: "M7", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC01-BP06", "SEC02-BP01"], title: "No threat model or principal inventory", fix: "One-page STRIDE model." },
      { id: "M8", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC06-BP01", "OPS03-BP05"], title: "Dependencies never scanned; no scheduled rebuild", fix: "pip-audit in CI and a monthly rebuild." },
      { id: "M9", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC07-BP01"], title: "No data classification or acceptable-use statement", fix: "Publish a short data policy." },
      { id: "M10", severity: "Medium", pillar: "Security", status: "open", bps: ["SEC10-BP03"], title: "No incident playbooks", fix: "Playbooks for leaked key, abusive caller, cost spike." },
      { id: "M11", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL07-BP02", "REL11-BP02", "REL11-BP04", "REL11-BP05"], title: "Health judged by MicroVM state; single base MicroVM", fix: "Probe /health in maintain(); MinVms 2 during events." },
      { id: "M12", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL01-BP01", "REL01-BP04"], title: "MicroVM memory quota not monitored", fix: "Alarm on launch-failed." },
      { id: "M13", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL13-BP01", "REL13-BP02"], title: "No RTO/RPO or recovery strategy", fix: "State objectives and document the rebuild." },
      { id: "M14", severity: "Medium", pillar: "Reliability", status: "open", bps: ["REL07-BP04", "REL12-BP03", "PERF05-BP02", "REL08-BP02"], title: "Load tests have no pass/fail targets", fix: "KPI gates in loadtest; stepped client counts." },
      { id: "M15", severity: "Medium", pillar: "Operational Excellence", status: "open", bps: ["OPS01-BP01", "OPS02-BP02", "REL06-BP01", "PERF05-BP01"], title: "No metrics, dashboard or canary", fix: "EMF metrics, CloudWatch dashboard, Synthetics canary." },
      { id: "M16", severity: "Medium", pillar: "Performance Efficiency", status: "open", bps: ["PERF01-BP01", "PERF01-BP03", "PERF01-BP04", "OPS02-BP01"], title: "No quantified performance targets", fix: "Write 2-3 measurable targets." },
      { id: "M17", severity: "Medium", pillar: "Operational Excellence", status: "open", bps: ["OPS04-BP01", "OPS04-BP02", "REL08-BP01"], title: "Router deploys hit all traffic at once, no rollback", fix: "Version, alias, smoke test and rollback command." },
      { id: "M18", severity: "Medium", pillar: "Cost Optimization", status: "in-progress", bps: ["COST06-BP01"], title: "Cost model covered MicroVM compute only", fix: "Cost per 1k decisions in loadtest (added)." },
    ],
    lowCount: 16,
  },
};
