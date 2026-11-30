# Well-Architected Review: Strands Decider shared endpoint (Lambda MicroVMs), review 2

> **Classification: CONFIDENTIAL** — This report contains sensitive infrastructure details and unremediated security findings. Restrict distribution to authorized personnel. Do not post to broadly visible channels or ticketing systems without explicit approval.

## Coverage Audit
- Run: 20261130T104047Z-r2v5, started 2026-11-30T10:40:47Z, mode full, scope all units (6 workload pillars + Cloud Foundations); no resume. Every count below covers this run only.
- Review status: COMPLETE
- BP pages read: 261 / 261 in scope (OPS 28, SEC 52, REL 63, PERF 26, COST 33, SUS 14, FND 45)
- Corpus: live index toc-contents.json, index_total_length 34791, 57 capabilities, manifest self-check valid: true.
- Read proof: agent-checked, not machine-verified. Every row records total_length = end_index, truncated false, a verbatim opening (desired-outcome) quote and a verbatim tail quote from the page's last content section. retrieval_method: mcp_read 261, web_fetch 0.
- Spot-check: 10 of 10 re-read pages matched their rows (SEC02-BP01, REL05-BP01, SEC11-BP01, OPS07-BP01, SEC11-BP05, REL08-BP01, COST01-BP01, SUS01-BP01, FND04-BP05, FND07-BP01); 0 mismatches, 0 shards redone. The sample detects quotes that are not on the page, not every slip.
- page_unreadable: none
- read_proof: unverified (20 rows, all tail-quote uniqueness only, statuses judged from the full page): SEC03-BP04 (S07), COST06-BP03 (S11), OPS02-BP02 (S25), REL03-BP02 (S38), REL06-BP05 (S41), REL13-BP05 (S45), PERF03-BP03 and PERF03-BP04 (S46), PERF04-BP02 (S47), PERF04-BP06 and PERF04-BP07 (S48), COST03-BP03 (S50), FND01-BP03 (S58), FND02-BP03 (S59), FND02-BP06 (S60), FND05-BP05 and FND05-BP06 (S65), FND06-BP03 (S67), FND06-BP05 (S68), FND07-BP03 (S69). Reason in each case: the page's last section is a single item, or the same list as a sibling page, so the tail quote cannot be unique within its shard.
- Cloud Foundations: in scope (full review). Unlike review 1, account-level evidence was read this time with read-only calls (Organizations, IAM, CloudTrail, GuardDuty, Security Hub, Config, Access Analyzer, Identity Center, Budgets, Cost Explorer, Data Exports), so 0 of 45 FND BPs are Cannot Determine (41 in review 1).
- Agent note: ledger rows were written with the file tools and, for a few shards, a shell heredoc carrying the agent's own row text (one append in S44 used a short Python string replace); no page text was processed by a program. Three rows (COST01-BP03, COST03-BP01, FND04-BP01) were corrected after a re-check of scripts/mvm.py showed the stacks do carry the project tag; their statuses did not change. The Per-Question table and the compact ledger below were built with awk over the ledger files.
- Review Integrity: no embedded instructions found
- Evidence ledger: `aws-well-architected-review-ledger/` (index.md, 69 shard files S01-S69, spot-check.md). One row per in-scope BP: URL, retrieval_method, read proof, verbatim opening and tail quotes, anti-pattern hit, status, risk, evidence with provenance, reason and recommendation.

## Executive Summary
- **Date**: 2026-11-30
- **Workload**: Strands Decider shared endpoint, a free strands-decider-2B decision API for AWS User Group Madurai, served from a Lambda MicroVM pool behind a router Lambda, with a website on S3 + CloudFront (ap-south-1)
- **Business Criticality**: standard (free, best-effort community service; stated, no SLA)
- **Lens Applied**: General
- **Packages Analyzed**: infra/router.yaml, infra/site.yaml, router/ (router.py, tests), microvm/ (app.py, Dockerfile, tests), scripts/mvm.py, .github/workflows/ci.yml, review/ (fixes and measurements), plus read-only account evidence
- **Capabilities Assessed**: 57/57 (50 workload pillar + 7 Cloud Foundations)
- **Findings**: 0 Critical, 1 High, 15 Medium, 16 Low
- **Overall Maturity**: 3. The workload fixes from review 1 hold up under the live framework: backups with a tested restore, alarms to email, per-key fairness, bf16 serving and a self-healing pool took the workload pillars from 9 High-risk gaps to 1. What remains is the operating envelope around the workload: human access, audit and detection, and a deploy path that runs by hand from a laptop. Scored from the six workload pillars only.

Workload BP totals (216 BPs, excluding Cloud Foundations), review 1 → review 2:

| Status | Review 1 | Review 2 |
|---|---|---|
| Implemented | 44 | 56 |
| Partially Implemented | 99 | 115 |
| Not Implemented | 27 | 28 |
| Not Applicable | 17 | 9 |
| Cannot Determine | 29 | 8 |

Gap risk (workload pillars): 9 High, 59 Medium, 58 Low in review 1 → 1 High, 63 Medium, 79 Low in review 2. Fewer Cannot Determine rows means more practices were actually judged, which is why the Medium and Low counts rose while the High count fell.

All 261 BPs, review 2: 56 Implemented, 134 Partially Implemented, 45 Not Implemented, 18 Not Applicable, 8 Cannot Determine. Gap risk: 2 High, 76 Medium, 101 Low.

The single High finding (H1) is new evidence, not a regression: the administrator IAM user that runs deploys signs in to the console with a password and no MFA, in the organization's management account. Fix it today (Next Steps, item 1).

## Architecture Overview
```plantuml
@startuml
title Strands Decider shared endpoint (review 2)
actor "Community app / builder" as user
actor "Operator workstation\n(IAM user, mvm.py)" as op
cloud "GitHub" {
  [Repo + Actions CI\n(tests, cfn-lint, web build)] as ci
}
rectangle "AWS account, ap-south-1" {
  [CloudFront + OAC\n(security headers)] as cf
  database "S3 site bucket\n(private, SSE-S3)" as site
  [Function URL\n(AuthType NONE, CORS *)] as url
  [Router Lambda\narm64, reserved conc. 20\nAPI-key auth, per-key limit 2\nself-healing] as router
  database "DynamoDB PoolTable\n(key hashes, pool, leases;\nPITR, Retain)" as ddb
  [EventBridge rate(5 min)\nmaintain] as eb
  node "Lambda MicroVM pool (Graviton)\nbase VM + burst VM\nbf16 model in snapshot\n/health stuck detection" as pool
  [CloudWatch Logs (7 d)\nmetric filters + 7 alarms] as cw
  [SNS AlarmTopic\n(email)] as sns
  database "S3 artifact bucket\n(image code, router zip)" as art
}
user --> cf : HTTPS website
cf --> site : OAC (SigV4)
user --> url : HTTPS + x-api-key
url --> router
router --> ddb : key lookup, leases
router --> pool : HTTPS + MicroVM auth token
eb --> router : maintain
router --> cw : JSON logs
pool --> cw : logs
cw --> sns : ALARM / OK
op --> art : upload
op --> router : CloudFormation deploy
op --> pool : image build
ci ..> op : (no deploy job)
@enduml
```

Callers send `POST /v1/systemone` with an `x-api-key` to a public Lambda function URL. The router checks the key's SHA-256 hash in DynamoDB (cached 5 minutes), enforces at most 2 in-flight requests per key through versioned leases, picks the least-busy healthy MicroVM and forwards the request with a 60 s timeout. A MicroVM that is RUNNING but stuck answers 503 on `/health`; the router then terminates and replaces it. Each MicroVM restores from a snapshot with the bf16 model already loaded on Graviton. EventBridge runs `maintain` every 5 minutes to retire, replace and suspend MicroVMs. The key table has point-in-time recovery and is retained on stack deletion. Four metric filters and seven alarms notify an SNS email topic. The website is a private S3 bucket behind CloudFront with origin access control. The two stacks are deployed with `scripts/mvm.py` from the operator's workstation; GitHub Actions only tests and lints.

## Pillar Scorecard
| Pillar | Score (1-5) | Capabilities Assessed | Key Strength | Key Gap |
| -------- | ------------- | ------------------- | -------------- | --------- |
| Operational Excellence | 3 (was 2) | 7/7 | Alarms with email and OK actions, CI on every push, written outage analysis (OPS06, OPS07) | Deploys by hand with no gate or rollback; no user-facing metrics (OPS03-BP01, OPS01-BP02) |
| Security | 3 (was 3) | 11/11 | Scoped workload roles, hashed keys, TLS-only private site bucket, OAC | Human access through long-term admin IAM credentials; no detection or audit trail (SEC02-BP02, SEC04-BP01) |
| Reliability | 3 (was 3) | 13/13 | PITR with tested restore, self-healing pool, per-key bulkhead, explicit timeouts (REL09, REL10-BP02, REL05-BP05) | No playbooks or canary; no edge protection; recovery waits on a launch (REL12-BP01, REL02-BP01, REL11-BP05) |
| Performance Efficiency | 4 (was 3) | 5/5 | bf16 on Graviton halved memory and p50; least-loaded routing; key-targeted DynamoDB access (PERF02, PERF04-BP04) | No written SLO, no per-request metrics or breaking point (PERF01-BP01, PERF05-BP01) |
| Cost Optimization | 4 (was 4) | 10/10 | Pay-per-use everywhere, idle suspend, cost per 1k decisions measured and cut 68% (COST05, COST09-BP02) | No numeric cost target, no anomaly detection, one tag key (COST01-BP02, COST01-BP01) |
| Sustainability | 4 (was 3) | 4/4 | Resources per decision measured; bf16 weights; no idle compute (SUS01-BP01, SUS02, SUS04) | No emissions view; Region chosen without carbon data (SUS01-BP02, SUS01-BP03) |
| Cloud Foundations (not in overall maturity) | 2 (was not scored) | 7/7 | Root has MFA and no access keys; workload roles federated; budgets exist (FND02-BP01, FND02-BP10) | Workload in the management account; admin user without MFA; no CloudTrail trail or GuardDuty (FND01-BP01, FND02-BP02, FND05-BP03) |

Denominators come from the frozen manifest: OPS 7, SEC 11, REL 13, PERF 5, COST 10, SUS 4, FND 7 capabilities.

## Per-Question Assessment
Status is the deterministic roll-up of each capability's BP rows; Risk is the highest gap risk among them; counts are Implemented/Partially/Not Implemented/Not Applicable/Cannot Determine.

| ID | Capability | Status | Risk | Key Evidence |
|---|---|---|---|---|
| OPS01 | Observe from multiple perspectives | Partially Implemented | Medium | 0/2/2/0/0; worst OPS01-BP01 |
| OPS02 | Derive essential insights | Partially Implemented | Medium | 1/2/2/0/1; worst OPS02-BP01 |
| OPS03 | Adopt change flow processes with quality gates | Partially Implemented | Medium | 0/5/0/0/0; worst OPS03-BP01 |
| OPS04 | Mitigate deployment risks | Partially Implemented | Medium | 0/3/0/0/0; worst OPS04-BP01 |
| OPS05 | Establish workload supportability for production | Partially Implemented | Medium | 0/2/1/0/1; worst OPS05-BP02 |
| OPS06 | Create an effective event response | Partially Implemented | Medium | 1/1/1/0/0; worst OPS06-BP01 |
| OPS07 | Learn and evolve from events | Partially Implemented | Low | 2/1/0/0/0; worst OPS07-BP03 |
| SEC01 | Securely operate your workload | Partially Implemented | Medium | 1/2/3/0/1; worst SEC01-BP01 |
| SEC02 | Identity management | Partially Implemented | High | 0/5/0/0/0; worst SEC02-BP02 |
| SEC03 | Permissions management | Partially Implemented | Low | 0/2/0/3/0; worst SEC03-BP01 |
| SEC04 | Detection | Partially Implemented | Medium | 0/1/1/0/0; worst SEC04-BP01 |
| SEC05 | Protecting networks | Partially Implemented | Medium | 0/3/1/0/0; worst SEC05-BP01 |
| SEC06 | Protecting compute | Partially Implemented | Medium | 1/2/2/0/0; worst SEC06-BP01 |
| SEC07 | Data classification | Partially Implemented | Low | 0/3/1/0/0; worst SEC07-BP01 |
| SEC08 | Protecting data at rest | Partially Implemented | Medium | 1/3/0/0/0; worst SEC08-BP04 |
| SEC09 | Protecting data in transit | Partially Implemented | Low | 1/2/0/0/0; worst SEC09-BP02 |
| SEC10 | Incident response | Partially Implemented | Medium | 0/1/3/0/1; worst SEC10-BP01 |
| SEC11 | Application security | Partially Implemented | Medium | 0/5/1/0/2; worst SEC11-BP03 |
| REL01 | Manage service quotas and constraints | Partially Implemented | Low | 1/2/1/1/1; worst REL01-BP01 |
| REL02 | Plan your network topology | Partially Implemented | Medium | 0/1/0/1/0; worst REL02-BP01 |
| REL03 | Design your workload service architecture | Partially Implemented | Low | 2/1/0/0/0; worst REL03-BP03 |
| REL04 | Design interactions in a distributed system to prevent failures | Implemented | - | 3/0/0/1/0 |
| REL05 | Design interactions in a distributed system to mitigate or withstand failures | Partially Implemented | Medium | 3/4/0/0/0; worst REL05-BP01 |
| REL06 | Monitor workload resources | Partially Implemented | Medium | 0/6/1/0/0; worst REL06-BP01 |
| REL07 | Design your workload to adapt to changes in demand | Partially Implemented | Medium | 2/2/0/0/0; worst REL07-BP01 |
| REL08 | Implement change | Partially Implemented | Medium | 0/5/0/0/0; worst REL08-BP01 |
| REL09 | Back up data | Partially Implemented | Medium | 1/3/1/0/0; worst REL09-BP01 |
| REL10 | Use fault isolation to protect your workload | Partially Implemented | Low | 1/2/0/0/0; worst REL10-BP01 |
| REL11 | Design your workload to withstand component failures | Partially Implemented | Medium | 1/5/1/0/0; worst REL11-BP01 |
| REL12 | Test reliability | Partially Implemented | Medium | 0/3/2/0/0; worst REL12-BP01 |
| REL13 | Plan for Disaster Recovery (DR) | Partially Implemented | Low | 0/4/0/1/0; worst REL13-BP01 |
| PERF01 | Validate workload performance requirements | Partially Implemented | Medium | 0/4/0/0/0; worst PERF01-BP01 |
| PERF02 | Compute and hardware | Partially Implemented | Medium | 2/3/0/0/0; worst PERF02-BP02 |
| PERF03 | Data management | Partially Implemented | Low | 3/2/0/0/0; worst PERF03-BP03 |
| PERF04 | Networking and content delivery | Partially Implemented | Low | 2/3/1/1/0; worst PERF04-BP01 |
| PERF05 | Monitor, test, and improve workload performance | Partially Implemented | Medium | 0/4/0/0/1; worst PERF05-BP01 |
| COST01 | Practice cloud financial management | Partially Implemented | Low | 0/4/0/0/0; worst COST01-BP01 |
| COST02 | Monitor cost and usage | Partially Implemented | Low | 1/2/0/0/0; worst COST02-BP01 |
| COST03 | Manage the lifecycle of resources | Partially Implemented | Low | 2/1/0/0/0; worst COST03-BP01 |
| COST04 | Plan for data transfer | Partially Implemented | Low | 1/1/1/0/0; worst COST04-BP01 |
| COST05 | Evaluate cost when selecting services | Partially Implemented | Low | 3/3/0/0/0; worst COST05-BP01 |
| COST06 | Select the correct resource type, size, and number | Partially Implemented | Low | 3/1/0/0/0; worst COST06-BP01 |
| COST07 | Select the best pricing model | Implemented | - | 2/0/0/1/0 |
| COST08 | Manage demand and supply resources | Partially Implemented | Low | 1/2/0/0/0; worst COST08-BP01 |
| COST09 | Optimize over time | Partially Implemented | Low | 1/1/0/0/0; worst COST09-BP01 |
| COST10 | Automate operations | Implemented | - | 2/0/0/0/0 |
| SUS01 | Measure and monitor sustainability | Partially Implemented | Low | 1/0/2/0/0; worst SUS01-BP02 |
| SUS02 | Optimize resource provisioning | Implemented | - | 4/0/0/0/0 |
| SUS03 | Enhance workload efficiency | Partially Implemented | Low | 3/1/0/0/0; worst SUS03-BP04 |
| SUS04 | Optimize data and processing | Implemented | - | 3/0/0/0/0 |
| FND01 | Multi-account environment | Not Implemented | Medium | 0/0/4/0/0; worst FND01-BP01 |
| FND02 | Identity and access management | Partially Implemented | High | 0/5/5/0/0; worst FND02-BP02 |
| FND03 | Central observability management | Partially Implemented | Low | 0/1/1/1/0; worst FND03-BP01 |
| FND04 | Resource and inventory management | Partially Implemented | Low | 0/6/0/2/0; worst FND04-BP01 |
| FND05 | Security and compliance | Partially Implemented | Medium | 0/5/5/1/0; worst FND05-BP03 |
| FND06 | Cloud financial management | Partially Implemented | Low | 0/2/2/2/0; worst FND06-BP01 |
| FND07 | Networking and connectivity | Not Applicable | - | 0/0/0/3/0 |

## BP Ledger (compact: every in-scope BP)
### Operational Excellence

| BP ID | Status | Risk |
|---|---|---|
| OPS01-BP01 | Partially Implemented | Medium |
| OPS01-BP02 | Not Implemented | Medium |
| OPS01-BP03 | Partially Implemented | Medium |
| OPS01-BP04 | Not Implemented | Medium |
| OPS02-BP01 | Partially Implemented | Medium |
| OPS02-BP02 | Not Implemented | Medium |
| OPS02-BP03 | Cannot Determine | - |
| OPS02-BP04 | Partially Implemented | Low |
| OPS02-BP05 | Not Implemented | Low |
| OPS02-BP06 | Implemented | - |
| OPS03-BP01 | Partially Implemented | Medium |
| OPS03-BP02 | Partially Implemented | Medium |
| OPS03-BP03 | Partially Implemented | Medium |
| OPS03-BP04 | Partially Implemented | Medium |
| OPS03-BP05 | Partially Implemented | Medium |
| OPS04-BP01 | Partially Implemented | Medium |
| OPS04-BP02 | Partially Implemented | Medium |
| OPS04-BP03 | Partially Implemented | Low |
| OPS05-BP01 | Partially Implemented | Low |
| OPS05-BP02 | Not Implemented | Medium |
| OPS05-BP03 | Cannot Determine | - |
| OPS05-BP04 | Partially Implemented | Low |
| OPS06-BP01 | Partially Implemented | Medium |
| OPS06-BP02 | Implemented | - |
| OPS06-BP03 | Not Implemented | Low |
| OPS07-BP01 | Implemented | - |
| OPS07-BP02 | Implemented | - |
| OPS07-BP03 | Partially Implemented | Low |

### Security

| BP ID | Status | Risk |
|---|---|---|
| SEC01-BP01 | Partially Implemented | Medium |
| SEC01-BP02 | Not Implemented | Medium |
| SEC01-BP03 | Not Implemented | Medium |
| SEC01-BP04 | Implemented | - |
| SEC01-BP05 | Partially Implemented | Low |
| SEC01-BP06 | Not Implemented | Medium |
| SEC01-BP07 | Cannot Determine | - |
| SEC02-BP01 | Partially Implemented | Low |
| SEC02-BP02 | Partially Implemented | High |
| SEC02-BP03 | Partially Implemented | Medium |
| SEC02-BP04 | Partially Implemented | Medium |
| SEC02-BP05 | Partially Implemented | Medium |
| SEC03-BP01 | Partially Implemented | Low |
| SEC03-BP02 | Not Applicable | - |
| SEC03-BP03 | Partially Implemented | Low |
| SEC03-BP04 | Not Applicable | - |
| SEC03-BP05 | Not Applicable | - |
| SEC04-BP01 | Partially Implemented | Medium |
| SEC04-BP02 | Not Implemented | Medium |
| SEC05-BP01 | Partially Implemented | Medium |
| SEC05-BP02 | Partially Implemented | Medium |
| SEC05-BP03 | Not Implemented | Medium |
| SEC05-BP04 | Partially Implemented | Low |
| SEC06-BP01 | Partially Implemented | Medium |
| SEC06-BP02 | Partially Implemented | Low |
| SEC06-BP03 | Implemented | - |
| SEC06-BP04 | Not Implemented | Medium |
| SEC06-BP05 | Not Implemented | Medium |
| SEC07-BP01 | Partially Implemented | Low |
| SEC07-BP02 | Partially Implemented | Low |
| SEC07-BP03 | Not Implemented | Low |
| SEC07-BP04 | Partially Implemented | Low |
| SEC08-BP01 | Implemented | - |
| SEC08-BP02 | Partially Implemented | Low |
| SEC08-BP03 | Partially Implemented | Low |
| SEC08-BP04 | Partially Implemented | Medium |
| SEC09-BP01 | Implemented | - |
| SEC09-BP02 | Partially Implemented | Low |
| SEC09-BP03 | Partially Implemented | Low |
| SEC10-BP01 | Not Implemented | Medium |
| SEC10-BP02 | Not Implemented | Medium |
| SEC10-BP03 | Not Implemented | Medium |
| SEC10-BP04 | Cannot Determine | - |
| SEC10-BP05 | Partially Implemented | Low |
| SEC11-BP01 | Cannot Determine | - |
| SEC11-BP02 | Partially Implemented | Low |
| SEC11-BP03 | Partially Implemented | Medium |
| SEC11-BP04 | Cannot Determine | - |
| SEC11-BP05 | Not Implemented | Medium |
| SEC11-BP06 | Partially Implemented | Low |
| SEC11-BP07 | Partially Implemented | Medium |
| SEC11-BP08 | Partially Implemented | Low |

### Reliability

| BP ID | Status | Risk |
|---|---|---|
| REL01-BP01 | Partially Implemented | Low |
| REL01-BP02 | Not Applicable | - |
| REL01-BP03 | Implemented | - |
| REL01-BP04 | Partially Implemented | Low |
| REL01-BP05 | Not Implemented | Low |
| REL01-BP06 | Cannot Determine | - |
| REL02-BP01 | Partially Implemented | Medium |
| REL02-BP02 | Not Applicable | - |
| REL03-BP01 | Implemented | - |
| REL03-BP02 | Implemented | - |
| REL03-BP03 | Partially Implemented | Low |
| REL04-BP01 | Implemented | - |
| REL04-BP02 | Implemented | - |
| REL04-BP03 | Implemented | - |
| REL04-BP04 | Not Applicable | - |
| REL05-BP01 | Partially Implemented | Medium |
| REL05-BP02 | Partially Implemented | Medium |
| REL05-BP03 | Partially Implemented | Low |
| REL05-BP04 | Implemented | - |
| REL05-BP05 | Implemented | - |
| REL05-BP06 | Implemented | - |
| REL05-BP07 | Partially Implemented | Low |
| REL06-BP01 | Partially Implemented | Medium |
| REL06-BP02 | Partially Implemented | Low |
| REL06-BP03 | Partially Implemented | Medium |
| REL06-BP04 | Partially Implemented | Low |
| REL06-BP05 | Partially Implemented | Low |
| REL06-BP06 | Partially Implemented | Low |
| REL06-BP07 | Not Implemented | Medium |
| REL07-BP01 | Partially Implemented | Medium |
| REL07-BP02 | Implemented | - |
| REL07-BP03 | Implemented | - |
| REL07-BP04 | Partially Implemented | Medium |
| REL08-BP01 | Partially Implemented | Medium |
| REL08-BP02 | Partially Implemented | Medium |
| REL08-BP03 | Partially Implemented | Low |
| REL08-BP04 | Partially Implemented | Low |
| REL08-BP05 | Partially Implemented | Medium |
| REL09-BP01 | Partially Implemented | Medium |
| REL09-BP02 | Partially Implemented | Medium |
| REL09-BP03 | Implemented | - |
| REL09-BP04 | Partially Implemented | Medium |
| REL09-BP05 | Not Implemented | Medium |
| REL10-BP01 | Partially Implemented | Low |
| REL10-BP02 | Implemented | - |
| REL10-BP03 | Partially Implemented | Low |
| REL11-BP01 | Partially Implemented | Medium |
| REL11-BP02 | Partially Implemented | Medium |
| REL11-BP03 | Implemented | - |
| REL11-BP04 | Partially Implemented | Medium |
| REL11-BP05 | Partially Implemented | Medium |
| REL11-BP06 | Partially Implemented | Low |
| REL11-BP07 | Not Implemented | Low |
| REL12-BP01 | Not Implemented | Medium |
| REL12-BP02 | Partially Implemented | Low |
| REL12-BP03 | Partially Implemented | Medium |
| REL12-BP04 | Partially Implemented | Low |
| REL12-BP05 | Not Implemented | Low |
| REL13-BP01 | Partially Implemented | Low |
| REL13-BP02 | Partially Implemented | Low |
| REL13-BP03 | Partially Implemented | Low |
| REL13-BP04 | Not Applicable | - |
| REL13-BP05 | Partially Implemented | Low |

### Performance Efficiency

| BP ID | Status | Risk |
|---|---|---|
| PERF01-BP01 | Partially Implemented | Medium |
| PERF01-BP02 | Partially Implemented | Low |
| PERF01-BP03 | Partially Implemented | Low |
| PERF01-BP04 | Partially Implemented | Medium |
| PERF02-BP01 | Partially Implemented | Low |
| PERF02-BP02 | Partially Implemented | Medium |
| PERF02-BP03 | Implemented | - |
| PERF02-BP04 | Implemented | - |
| PERF02-BP05 | Partially Implemented | Low |
| PERF03-BP01 | Implemented | - |
| PERF03-BP02 | Implemented | - |
| PERF03-BP03 | Partially Implemented | Low |
| PERF03-BP04 | Implemented | - |
| PERF03-BP05 | Partially Implemented | Low |
| PERF04-BP01 | Partially Implemented | Low |
| PERF04-BP02 | Partially Implemented | Low |
| PERF04-BP03 | Not Applicable | - |
| PERF04-BP04 | Implemented | - |
| PERF04-BP05 | Implemented | - |
| PERF04-BP06 | Partially Implemented | Low |
| PERF04-BP07 | Not Implemented | Low |
| PERF05-BP01 | Partially Implemented | Medium |
| PERF05-BP02 | Partially Implemented | Medium |
| PERF05-BP03 | Partially Implemented | Low |
| PERF05-BP04 | Partially Implemented | Low |
| PERF05-BP05 | Cannot Determine | - |

### Cost Optimization

| BP ID | Status | Risk |
|---|---|---|
| COST01-BP01 | Partially Implemented | Low |
| COST01-BP02 | Partially Implemented | Low |
| COST01-BP03 | Partially Implemented | Low |
| COST01-BP04 | Partially Implemented | Low |
| COST02-BP01 | Partially Implemented | Low |
| COST02-BP02 | Implemented | - |
| COST02-BP03 | Partially Implemented | Low |
| COST03-BP01 | Partially Implemented | Low |
| COST03-BP02 | Implemented | - |
| COST03-BP03 | Implemented | - |
| COST04-BP01 | Partially Implemented | Low |
| COST04-BP02 | Not Implemented | Low |
| COST04-BP03 | Implemented | - |
| COST05-BP01 | Partially Implemented | Low |
| COST05-BP02 | Partially Implemented | Low |
| COST05-BP03 | Implemented | - |
| COST05-BP04 | Implemented | - |
| COST05-BP05 | Implemented | - |
| COST05-BP06 | Partially Implemented | Low |
| COST06-BP01 | Partially Implemented | Low |
| COST06-BP02 | Implemented | - |
| COST06-BP03 | Implemented | - |
| COST06-BP04 | Implemented | - |
| COST07-BP01 | Implemented | - |
| COST07-BP02 | Implemented | - |
| COST07-BP03 | Not Applicable | - |
| COST08-BP01 | Partially Implemented | Low |
| COST08-BP02 | Partially Implemented | Low |
| COST08-BP03 | Implemented | - |
| COST09-BP01 | Partially Implemented | Low |
| COST09-BP02 | Implemented | - |
| COST10-BP01 | Implemented | - |
| COST10-BP02 | Implemented | - |

### Sustainability

| BP ID | Status | Risk |
|---|---|---|
| SUS01-BP01 | Implemented | - |
| SUS01-BP02 | Not Implemented | Low |
| SUS01-BP03 | Not Implemented | Low |
| SUS02-BP01 | Implemented | - |
| SUS02-BP02 | Implemented | - |
| SUS02-BP03 | Implemented | - |
| SUS02-BP04 | Implemented | - |
| SUS03-BP01 | Implemented | - |
| SUS03-BP02 | Implemented | - |
| SUS03-BP03 | Implemented | - |
| SUS03-BP04 | Partially Implemented | Low |
| SUS04-BP01 | Implemented | - |
| SUS04-BP02 | Implemented | - |
| SUS04-BP03 | Implemented | - |

### Cloud Foundations

| BP ID | Status | Risk |
|---|---|---|
| FND01-BP01 | Not Implemented | Medium |
| FND01-BP02 | Not Implemented | Medium |
| FND01-BP03 | Not Implemented | Medium |
| FND01-BP04 | Not Implemented | Low |
| FND02-BP01 | Partially Implemented | Medium |
| FND02-BP02 | Partially Implemented | High |
| FND02-BP03 | Not Implemented | Medium |
| FND02-BP04 | Not Implemented | Medium |
| FND02-BP05 | Partially Implemented | Medium |
| FND02-BP06 | Not Implemented | Medium |
| FND02-BP07 | Not Implemented | Low |
| FND02-BP08 | Not Implemented | Medium |
| FND02-BP09 | Partially Implemented | Medium |
| FND02-BP10 | Partially Implemented | Medium |
| FND03-BP01 | Partially Implemented | Low |
| FND03-BP02 | Not Applicable | - |
| FND03-BP03 | Not Implemented | Low |
| FND04-BP01 | Partially Implemented | Low |
| FND04-BP02 | Partially Implemented | Low |
| FND04-BP03 | Not Applicable | - |
| FND04-BP04 | Partially Implemented | Low |
| FND04-BP05 | Partially Implemented | Low |
| FND04-BP06 | Partially Implemented | Low |
| FND04-BP07 | Not Applicable | - |
| FND04-BP08 | Partially Implemented | Low |
| FND05-BP01 | Partially Implemented | Low |
| FND05-BP02 | Not Applicable | - |
| FND05-BP03 | Not Implemented | Medium |
| FND05-BP04 | Partially Implemented | Low |
| FND05-BP05 | Partially Implemented | Low |
| FND05-BP06 | Not Implemented | Low |
| FND05-BP07 | Not Implemented | Medium |
| FND05-BP08 | Partially Implemented | Low |
| FND05-BP09 | Not Implemented | Low |
| FND05-BP10 | Not Implemented | Low |
| FND05-BP11 | Partially Implemented | Low |
| FND06-BP01 | Not Implemented | Low |
| FND06-BP02 | Not Implemented | Low |
| FND06-BP03 | Partially Implemented | Low |
| FND06-BP04 | Not Applicable | - |
| FND06-BP05 | Partially Implemented | Low |
| FND06-BP06 | Not Applicable | - |
| FND07-BP01 | Not Applicable | - |
| FND07-BP02 | Not Applicable | - |
| FND07-BP03 | Not Applicable | - |

Evidence ledger: `/Users/poobalan/Projects/My Projects/decider-microvms/aws-well-architected-review-ledger/` (69 shard files S01-S69, `spot-check.md`)

## Critical and High Risk Findings

### H1 · Security + Cloud Foundations · Human administrator access relies on long-term IAM credentials without MFA
- **Description**: The operator works through an IAM user in the Administrator group of the organization's management account. It has a console password (last used 2026-11-29) and no MFA device, and its long-lived access key runs every deploy. No password policy and no IAM Identity Center exist. Four IAM users hold active keys, one unused since 2023-04.
- **BP text**: FND02-BP02 anti-pattern: "Allowing human identities to authenticate without multi-factor authentication, creating single points of failure when credentials are exposed." SEC02-BP02 anti-pattern: "Developers use long-term access keys from IAM users instead of requesting temporary credentials through federation."
- **Evidence**: read-only IAM calls on 2026-11-30 (ListMFADevices 0 for every user, GetLoginProfile, GetAccessKeyLastUsed, GetAccountPasswordPolicy NoSuchEntity, sso-admin ListInstances 0); deploys via scripts/mvm.py run as an IAM user principal.
- **Impact**: Impact Severe, Likelihood Medium. One phished or reused password gives full control of the organization root and the workload.
- **Recommendation**: Today, register a passkey or security key on the administrator user, set a 14-character password policy, and deactivate keys unused for 90 days. Next, enable IAM Identity Center with an MFA-required admin permission set, switch mvm.py to an SSO profile, and delete the IAM user keys.
- **Effort**: 30 minutes today; 1 day for Identity Center.
- **AWS services**: IAM, IAM Identity Center, IAM Access Analyzer.
- **Ledger rows**: FND02-BP02, SEC02-BP02, FND02-BP03, FND02-BP04, FND02-BP05, FND02-BP08, FND02-BP09, FND02-BP10, SEC02-BP05, SEC08-BP04.

## Medium Risk Findings

- **M1 · FND+SEC · Workload runs in the organization's management account with no guardrails.** FND01-BP01 anti-pattern: "Running production workloads in the management account, exposing the entire organization to the scope of impact of a single workload." The organization has 1 account, 0 OUs and only FullAWSAccess. Impact Moderate, Likelihood Low. Create a workload account under a Workloads OU, redeploy with mvm.py, add a deny-list SCP. Rows: FND01-BP01, FND01-BP03, FND02-BP06, SEC01-BP01.
- **M2 · SEC+FND · No audit trail beyond 90-day event history and no threat detection.** SEC04-BP01 anti-pattern: "Teams enable logging on some components but leave others silent, which creates blind spots during investigations." DescribeTrails returned 0 trails; GuardDuty, Security Hub and Config are off. Impact Moderate, Likelihood Medium. Create a multi-Region trail to an Object Lock bucket; enable GuardDuty and route High findings to the alarm topic. Rows: FND05-BP03, FND05-BP07, SEC04-BP01, SEC04-BP02, SEC01-BP02, SEC01-BP03, SEC06-BP05, FND02-BP01.
- **M3 · OPS+REL+SEC · Deploys run by hand from a workstation, not gated by CI, review or rollback.** SEC11-BP05 anti-pattern: "The same person writes and approves the change." CI tests every push but deploys are `mvm.py router/site` from a laptop with direct pushes to main. Impact Moderate, Likelihood Medium. Branch protection with required CI, a GitHub OIDC deploy job with a smoke test and rollback. Rows: OPS03-BP01..04, OPS04-BP01, OPS04-BP02, REL08-BP01, REL08-BP02, REL08-BP05, SEC11-BP05, SEC11-BP07, SEC06-BP04.
- **M4 · REL+SEC · Public API has no edge protection against floods.** REL05-BP02 anti-pattern: "Rate limiting on a per-IP-address basis is missing." The Function URL is reachable directly; per-key limits and reserved concurrency 20 are the only brakes. Impact Moderate, Likelihood Low. Put the API behind CloudFront with AWS WAF managed and rate-based rules. Rows: REL02-BP01, REL05-BP02, SEC05-BP03.
- **M5 · SEC · MicroVMs keep internet ingress and egress the serving path does not need.** SEC05-BP02 anti-pattern: "Teams apply controls to ingress traffic or egress traffic, but not both." Pool MicroVMs carry INTERNET_EGRESS although the model runs offline. Impact Moderate, Likelihood Low. Launch pool MicroVMs without the egress connector and keep it for image builds only. Rows: SEC05-BP01, SEC05-BP02.
- **M6 · OPS+REL+PERF · No user-experience metrics, canary, tracing or dashboard.** OPS01-BP02 anti-pattern: "Teams monitor server-side metrics only, so they learn about a slow page from customer complaints rather than data." No Synthetics canary, RUM, X-Ray or dashboard in either template. Impact Moderate, Likelihood Medium. Add a canary on /v1/systemone, EMF metrics (decisions served, p90), Lambda active tracing and one dashboard. Rows: OPS01-BP01..04, OPS02-BP01, OPS02-BP02, REL06-BP01, REL06-BP07, REL11-BP01, PERF05-BP01, PERF01-BP04, PERF02-BP02.
- **M7 · PERF+REL · No performance SLO and no known breaking point.** PERF01-BP01 anti-pattern: "Teams state performance goals in qualitative terms without quantifiable targets that can be tested." The only target is a 30 s p90 alarm. Impact Moderate, Likelihood Medium. Write p90 and cost targets in the README, make loadtest fail on them, and ramp load to find the limit. Rows: PERF01-BP01, PERF05-BP02, REL07-BP04, REL12-BP03.
- **M8 · SEC+OPS+REL · No incident response plan, playbooks or escalation path.** SEC10-BP03 anti-pattern: "Teams respond to each incident from scratch, repeating investigation work under pressure." Containment tools exist, but the stuck-MicroVM outage was handled ad hoc and alarms link to no steps. Impact Moderate, Likelihood Medium. Write docs/playbooks.md (5xx, leaked key, flood) and link it from every AlarmDescription. Rows: SEC10-BP01, SEC10-BP02, SEC10-BP03, OPS05-BP02, REL12-BP01, OPS06-BP01, REL06-BP03.
- **M9 · REL · Backups share the production account and identity; restores are not scheduled.** REL09-BP05 anti-pattern: "You manage backup governance with the same identities that administer production, leaving no trust boundary between them." PITR works and was tested once, but the same admin can delete table and backups. Impact Moderate, Likelihood Low. Enable DeletionProtection, an AWS Backup plan with Vault Lock, and a monthly scripted restore test. Rows: REL09-BP01, REL09-BP02, REL09-BP04, REL09-BP05.
- **M10 · REL · Recovery from a lost MicroVM waits on a new launch.** REL11-BP05 anti-pattern: "Workloads try to acquire resources dynamically during a failure." With MinVms 1, a failed base MicroVM is replaced during the failure. Impact Moderate, Likelihood Low. Run MinVms 2 during scheduled events. Rows: REL11-BP02, REL11-BP04, REL11-BP05, REL05-BP01.
- **M11 · OPS+SEC · No dependency or code security scanning in CI.** SEC11-BP03 outcome: "Your pipelines run security tests automatically at multiple stages, from the code repository through the build." CI has unit tests and cfn-lint only. Impact Moderate, Likelihood Medium. Add pip-audit, bandit, gitleaks and Dependabot. Rows: OPS03-BP05, SEC11-BP03, SEC06-BP01.
- **M12 · SEC · No threat model.** SEC01-BP06 anti-pattern: "Teams rely on unstructured, one-off reviews to find threats in complex systems." Key leakage, key abuse and prompt-injected text were handled ad hoc. Impact Moderate, Likelihood Low. One-page STRIDE model in Threat Composer linked to mitigations. Rows: SEC01-BP06.
- **M13 · SEC · Caller API keys never expire or rotate.** SEC02-BP03 anti-pattern: "Teams never rotate credentials, so a single instance of unauthorized access remains there indefinitely." Keys are hashed and shown once, but have no expiry. Impact Moderate, Likelihood Low. Add expires_at and last_used to key items and a reissue path. Rows: SEC02-BP03, SEC02-BP04.
- **M14 · FND · Account alternate contacts are unset.** FND01-BP02 anti-pattern: "Leaving alternate contacts for AWS accounts unpopulated, causing critical notifications to be missed." GetAlternateContact returned ResourceNotFoundException for all three types. Impact Moderate, Likelihood Medium. Set security, billing and operations contacts. Rows: FND01-BP02.
- **M15 · REL · Some supporting resources sit outside CloudFormation.** REL07-BP01 outcome: "Your infrastructure is defined as code and stored in a version control system, so every change is reviewable, auditable, and repeatable." The artifact bucket, MicroVM roles, log group and image are created by boto3 in mvm.py. Impact Moderate, Likelihood Low. Move them into a third stack and run drift detection. Rows: REL07-BP01.

## Low Risk Findings

| ID | Pillar | Title | Recommendation |
|---|---|---|---|
| L1 | REL+FND | Quotas alarmed only after a launch fails (REL01-BP01, REL01-BP04, REL01-BP05, FND04-BP05) | Publish MicroVM memory in use from maintain() and alarm at 75% of the quota |
| L2 | REL | Recovery objectives and DR plan not written down (REL13-BP01, REL13-BP02, REL13-BP03, REL13-BP05) | State RTO/RPO and the rebuild order in the README; add `mvm.py restore` |
| L3 | REL+FND | Logs kept 7 days; monitoring reviewed only after incidents (REL06-BP02, REL06-BP04, REL06-BP05, REL06-BP06, FND03-BP01, FND05-BP04, FND05-BP10) | Raise retention to 30-90 days and save the outage Logs Insights queries |
| L4 | REL+FND | Resilience tests are one-off (REL08-BP03, REL12-BP02, REL12-BP04, REL12-BP05, FND04-BP08) | Script a MicroVM-termination experiment with a stop condition; quarterly game day |
| L5 | REL+OPS | New versions take all traffic at once (REL08-BP04, OPS04-BP03) | Lambda versions behind an alias with a short canary shift |
| L6 | COST+FND | One tag key, not activated for cost reporting; no data exports (COST01-BP03, COST03-BP01, COST02-BP01, COST02-BP03, FND04-BP01, FND06-BP01, FND06-BP02) | Add Owner and Environment tags, activate cost allocation tags, create a CUR 2.0 export |
| L7 | COST+FND | Cost targets, anomaly detection and review cadence missing (COST01-BP01, COST01-BP02, COST01-BP04, COST05-BP01, COST05-BP02, COST05-BP06, COST09-BP01, FND06-BP03, FND06-BP05) | Write a cost-per-1k target, enable Cost Anomaly Detection, review monthly |
| L8 | COST | Data transfer not documented or modeled (COST04-BP01, COST04-BP02) | Add response bytes x egress rate to loadtest's cost estimate |
| L9 | PERF | Network latency not measured per hop or from other locations (PERF04-BP01, PERF04-BP02, PERF04-BP06, PERF04-BP07) | Log router-to-MicroVM time separately; measure from a second location |
| L10 | SUS | No emissions view; Region chosen without carbon data (SUS01-BP02, SUS01-BP03, SUS03-BP04) | Add a CloudWatch dashboard and record the Region trade-off |
| L11 | SEC+FND | Data classification and key standards implicit (SEC07-BP01..04, SEC08-BP02, SEC08-BP03, SEC09-BP02, SEC09-BP03, FND05-BP11) | Add a data and key table to the README; tag PoolTable data-class |
| L12 | SEC+FND | Pipeline and image hygiene (SEC06-BP02, SEC11-BP02, SEC11-BP06, SEC11-BP08, FND04-BP04, FND05-BP01, FND05-BP08) | Pin actions to SHAs, add cfn-guard rules, monthly image rebuild |
| L13 | SEC+FND | Permissions not analysed; no data perimeter (SEC03-BP01, SEC03-BP03, FND02-BP07) | Create an Access Analyzer unused-access analyzer; later an RCP |
| L14 | OPS+SEC | Operational docs and runbooks thin (OPS02-BP04, OPS02-BP05, OPS05-BP01, OPS05-BP04, OPS06-BP03, OPS07-BP03, SEC01-BP05, SEC02-BP01, SEC05-BP04, SEC10-BP05) | docs/ index with owners and last-reviewed dates |
| L15 | FND | Foundation services absent for a single account (FND01-BP04, FND03-BP03, FND04-BP02, FND04-BP06, FND05-BP05, FND05-BP06, FND05-BP09) | Revisit after the account split: Health rule to SNS, Resource Explorer, drift checks |
| L16 | REL+PERF+COST | Smaller design refinements (REL03-BP03, REL05-BP03, REL05-BP07, REL10-BP01, REL10-BP03, REL11-BP06, REL11-BP07, PERF01-BP02, PERF01-BP03, PERF02-BP01, PERF02-BP05, PERF03-BP03, PERF03-BP05, PERF05-BP03, PERF05-BP04, COST06-BP01, COST08-BP01, COST08-BP02) | See each ledger row's recommendation |

## Cross-Pillar Trade-offs
- **One human credential sits under four pillars.** H1 (SEC02-BP02, FND02-BP02), M2 (FND05-BP03), M3 (OPS03-BP04) and M9 (REL09-BP05) all trace to the same IAM user: it deploys, it administers backups, and nothing records or detects what it does. REL09-BP05's anti-pattern, "You manage backup governance with the same identities that administer production", is the reliability face of the security gap. Resolution: fix identity first (H1), then move deploys to a GitHub OIDC role (M3), which also gives the audit trail a narrower set of principals to watch.
- **Edge protection versus latency and cost (M4 vs PERF04-BP06, COST04).** Putting CloudFront and AWS WAF in front of the Function URL adds a hop and a small per-request charge, but PERF04-BP06 notes CloudFront can terminate TLS near the caller, and inference dominates latency (about 1 s per request). Resolution: do it, and measure p50/p90 before and after (L9).
- **Static stability versus idle cost (M10 vs COST03-BP02, SUS02).** MinVms 2 doubles standing capacity. REL11-BP05's outcome says "Capacity to absorb a failure is provisioned before the failure, not requested during it", while the cost and sustainability pillars reward the current suspend-on-idle design. Resolution: MinVms 2 only during scheduled events, set by `mvm.py router`, MinVms 1 otherwise.

## Prioritize Improvements — Eisenhower Matrix

| Quadrant | Action | Findings |
| ---------- | -------- | ---------- |
| **Do First** (High Importance, Low Effort) | Implement immediately | H1 (MFA, key cleanup), M2, M6 (canary), M7, M8, M11, M14 |
| **Plan** (High Importance, High Effort) | Schedule in roadmap, break into phases | H1 (Identity Center), M1, M3, M4, M6 (metrics, tracing, dashboard), M9 |
| **Delegate** (Low Importance, Low Effort) | Batch together | M5, M10, M12, M13, L1, L2, L3, L6, L7, L11, L12, L13, L14 |
| **Defer** (Low Importance, High Effort) | Revisit in next iteration | M15, L4, L5, L8, L9, L10, L15, L16 |

## Prioritized Remediation Plan

### Quick Wins (< 1 week) — "Do First" quadrant
| Finding | Action | SMART Goal | Owner Suggestion | Effort |
| --------- | -------- | ----------- | ----------------- | -------- |
| H1 | MFA on the admin user, password policy, deactivate stale keys | 0 console users without MFA and 0 keys unused for 90+ days, by 2026-12-01 | Account owner | 30 min |
| M14 | Set security, billing and operations alternate contacts | 3 of 3 contacts set, by 2026-12-01 | Account owner | 10 min |
| M2 | Multi-Region CloudTrail trail with Object Lock; GuardDuty with High findings to the alarm topic | Trail and detector live in ap-south-1 and us-east-1, by 2026-12-05 | Operator | 2 h |
| M8 | docs/playbooks.md for 5xx, leaked key and flood, linked from each AlarmDescription | 7 of 7 alarms link a playbook, by 2026-12-05 | Operator | 3 h |
| M7 | p90 and cost-per-1k targets in README; loadtest fails when missed | loadtest exits non-zero above target, by 2026-12-05 | Operator | 2 h |
| M11 | pip-audit, bandit, gitleaks in CI; Dependabot on | CI fails on High findings, by 2026-12-05 | Operator | 2 h |
| M6 | Synthetics canary on /health and /v1/systemone every 5 min | Canary alarm on the topic, by 2026-12-07 | Operator | 2 h |

### Foundation (1-4 weeks) — "Plan" quadrant
| Finding | Action | Phases | Effort | Dependencies |
| --------- | -------- | -------- | -------- | -------------- |
| M3 | Branch protection; GitHub OIDC deploy job with smoke test and rollback | 1. protect main 2. OIDC role scoped to the two stacks 3. deploy job + smoke test 4. remove workstation deploys | 2 days | H1 |
| M4 | CloudFront + AWS WAF in front of the Function URL | 1. distribution with no caching 2. WAF managed + rate rules 3. restrict direct Function URL use | 1 day | none |
| M6 | EMF metrics, Lambda active tracing with request IDs, one dashboard | 1. metrics 2. tracing 3. dashboard in router.yaml | 1 day | none |
| M9 | DeletionProtection, AWS Backup plan with Vault Lock, monthly restore test | 1. protection 2. backup plan 3. scheduled restore check | 1 day | M1 for a separate vault account |
| H1 | IAM Identity Center with MFA-required permission sets; delete IAM user keys | 1. enable 2. permission sets 3. switch mvm.py to SSO 4. delete keys | 1 day | none |

### Strategic (1-3 months) — "Plan" quadrant (complex)
| Finding | Action | Phases | Effort | Dependencies |
| --------- | -------- | -------- | -------- | -------------- |
| M1 | Move the workload to its own account under a Workloads OU; baseline SCPs | 1. create account 2. redeploy with mvm.py 3. move keys table (restore) 4. SCPs on the OU | 3-5 days | H1, M3 |

### Delegate (batch & assign) — "Delegate" quadrant
| Finding | Action | Owner Suggestion | Effort |
| --------- | -------- | ----------------- | -------- |
| M5 | Launch pool MicroVMs without INTERNET_EGRESS | Operator | 1 h |
| M10 | MinVms 2 during scheduled events | Operator | 15 min per event |
| M12 | One-page threat model | Co-maintainer | 2 h |
| M13 | expires_at and last_used on keys | Operator | 3 h |
| L1, L2, L3, L6, L7, L11, L12, L13, L14 | Batch of small config and README changes | Co-maintainer | 1-2 days total |

### Deferred — Revisit Next Iteration
M15, L4, L5, L8, L9, L10, L15 and L16 are low-impact at the current scale (one maintainer, two MicroVMs, spend under the 10 USD monthly budget). Revisit after the account split (M1) or if MaxVms grows.

## Next Steps
1. Register an MFA device on the administrator IAM user, set a 14-character password policy, and deactivate the access key unused since 2023 (H1).
2. Set the account's three alternate contacts (M14).
3. Create a multi-Region CloudTrail trail with Object Lock and enable GuardDuty, routing High findings to the existing alarm topic (M2).
4. Write docs/playbooks.md and link it from every alarm's description (M8).
5. Protect main with required CI and add pip-audit, bandit and gitleaks to ci.yml (M3, M11).
