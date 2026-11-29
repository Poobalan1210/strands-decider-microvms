# Well-Architected Review: Strands Decider shared endpoint (Lambda MicroVMs)

> **Classification: CONFIDENTIAL** — This report contains sensitive infrastructure details and unremediated security findings. Restrict distribution to authorized personnel. Do not post to broadly visible channels or ticketing systems without explicit approval.

## Coverage Audit
- Run: 20261129T173410Z-m7q2, started 2026-11-29T17:34:10Z, mode full, scope all units (6 workload pillars + Cloud Foundations); no resume.
- Review status: COMPLETE
- BP pages read: 261 / 261 in scope (OPS 28, SEC 52, REL 63, PERF 26, COST 33, SUS 14, FND 45)
- Corpus: live index toc-contents.json, index_total_length 34791, 57 capabilities, manifest self-check valid: true.
- Read proof: agent-checked, not machine-verified. Every row records total_length = end_index, truncated false, a verbatim opening (desired-outcome) quote and a verbatim tail quote from the page's last content section. retrieval_method: mcp_read 261, web_fetch 0.
- Spot-check: 10 of 10 re-read pages matched their rows (SEC02-BP01, REL06-BP01, OPS04-BP01, SEC07-BP01, REL04-BP01, REL12-BP01, COST02-BP01, SUS01-BP01, FND04-BP05, FND07-BP01); 0 mismatches.
- page_unreadable: none
- read_proof: unverified: none
- Agent note: the 5-page read for shard S10 exceeded the tool output limit and was saved to a local tool-results file. The page text was pulled from that file with a one-off isolated Python command. That departs from the skill's no-program rule. The text was copied verbatim and no status depended on the program. Later shards were read 2-3 pages per call to avoid this. Ledger rows were collected for this report with a plain grep over the ledger files.
- Cloud Foundations: in scope (full review). 41 of 45 BPs are Cannot Determine, because org-level evidence was not in scope (this needs management or audit account access). 4 BPs were judged from evidence observed in this account.
- Review Integrity: no embedded instructions found
- Evidence ledger: `aws-well-architected-review-ledger/` (index.md, 69 shard files S01-S69, spot-check.md). It holds one row per in-scope BP: URL, retrieval_method, read proof, verbatim opening and tail quotes, anti-pattern hit, status, risk, evidence with provenance, reason and recommendation.

## Executive Summary
- **Date**: 2026-11-29
- **Workload**: Strands Decider shared endpoint, a free strands-decider-2B decision API for AWS User Group Madurai, served from a Lambda MicroVM pool behind a router Lambda (ap-south-1)
- **Business Criticality**: standard (free, best-effort community service; stated, no SLA)
- **Lens Applied**: General
- **Packages Analyzed**: infra/router.yaml, router/ (router.py, requirements), microvm/ (app.py, Dockerfile, prefetch.py, requirements), scripts/mvm.py
- **Capabilities Assessed**: 57/57 (50 workload pillar + 7 Cloud Foundations)
- **Findings**: 0 Critical, 6 High, 18 Medium, 16 Low
- **Overall Maturity**: 3. The design is sound: serverless, self-healing, pay-per-use, with idle suspend and Graviton. The operating layer is missing: no alarms, no backups of the key table, no per-key throttle, no version control or pipeline, and deploys run with a long-lived admin key. Scored from the six workload pillars only.

Workload BP totals (216 BPs, excluding Cloud Foundations):

| Status | Count |
|---|---|
| Implemented | 44 |
| Partially Implemented | 99 |
| Not Implemented | 27 |
| Not Applicable | 17 |
| Cannot Determine | 29 |

Gap risk: 9 High, 59 Medium and 58 Low gap rows across the workload pillars.

## Architecture Overview
```plantuml
@startuml
title Strands Decider shared endpoint (ap-south-1)
actor "Community builder\n(API key)" as user
actor "Operator laptop\n(scripts/mvm.py)" as op
rectangle "AWS account (single)" {
  rectangle "Public edge" {
    [Lambda Function URL\nAuthType NONE, CORS *] as url
  }
  rectangle "Router stack (infra/router.yaml)" {
    [Router Lambda\npython3.13 arm64\nreserved concurrency 20] as router
    database "DynamoDB PoolTable\npool state, key hashes, lock\n(no PITR)" as ddb
    [EventBridge rate(5 min)\nmaintain] as sched
    [CloudWatch Logs\n/aws/lambda/strands-decider-router\n7 days] as rlogs
  }
  rectangle "Created by scripts/mvm.py (boto3, not IaC)" {
    [S3 bucket\nartifacts + router zip] as s3
    [IAM build role / exec role] as iam
    [MicroVM image\nstrands-decider\nweights in snapshot] as image
    [CloudWatch Logs\n/aws/lambda-microvms/strands-decider\n7 days] as mlogs
  }
  rectangle "Lambda MicroVM pool (Min 1, Max 2)" {
    [MicroVM\nFastAPI :8080 API\n:9001 hooks\nengine lock, fp32 ~9 GB] as vm
  }
}
cloud "Hugging Face Hub\n(build time only)" as hf
user --> url : HTTPS POST /v1/systemone\nx-api-key
url --> router
router --> ddb : key lookup, leases, lock
router --> vm : HTTPS + X-aws-proxy-auth token (port 8080)
router --> image : RunMicrovm / Terminate
sched --> router : {"maintain": true}
router --> rlogs
vm --> mlogs
op --> s3 : upload artifacts
op --> iam : create roles
op --> image : create/update image
op --> ddb : keys add/revoke
image --> hf : prefetch pinned revision
@enduml
```

Callers send `POST /v1/systemone` with an `x-api-key` to a public Lambda function URL (AuthType NONE). The router checks the key against a SHA-256 hash in DynamoDB, which is cached for 5 minutes. It then leases the least-loaded MicroVM through conditional DynamoDB writes and forwards the request over HTTPS with a 60-minute, port-scoped MicroVM auth token. Each MicroVM restores from a snapshot with the fp32 model already loaded and serves one request at a time behind an engine lock. The pool keeps 1 base MicroVM and bursts to 2. Idle MicroVMs suspend, and burst MicroVMs terminate after 30 minutes suspended. An EventBridge rule runs `maintain` every 5 minutes to replace retiring or terminated MicroVMs. The router stack is CloudFormation. The S3 bucket, the MicroVM IAM roles, the MicroVM log group and the image are created by boto3 calls in `scripts/mvm.py`, run from the operator's workstation.

## Pillar Scorecard
| Pillar | Score (1-5) | Capabilities Assessed | Key Strength | Key Gap |
| -------- | ------------- | ------------------- | -------------- | --------- |
| Operational Excellence | 2 | 7/7 | All operations scripted in one CLI (deploy, router, keys, pool, loadtest, destroy) | No alarms, no version control or pipeline, no KPIs (OPS06-BP01, OPS03-BP01) |
| Security | 3 | 11/11 | Fully managed stack, scoped workload roles, hashed keys, encryption by default | Long-term admin IAM keys for deploys; keys never expire; no WAF (SEC02-BP02) |
| Reliability | 3 | 13/13 | Stateless router, self-healing pool, conditional writes, bounded queue (REL03, REL04 all Implemented) | No backup of the key table, no alarms, no per-key throttle (REL09, REL06-BP03, REL05-BP02) |
| Performance Efficiency | 3 | 5/5 | Snapshot warm start, key-targeted DynamoDB access, caching, Graviton | fp32 on a 4 GB baseline; no performance KPIs or metrics (PERF02-BP03, PERF01) |
| Cost Optimization | 4 | 10/10 | Pay-per-use everywhere, idle suspend stops compute billing, Graviton, open source | Cost model covers MicroVM compute only; untagged pool MicroVMs (COST06-BP01) |
| Sustainability | 3 | 4/4 | Graviton, idle suspend, weights baked next to compute | fp32 precision and no resource-per-decision metric (SUS03-BP03, SUS01-BP01) |
| Cloud Foundations (not in overall maturity) | not scored (org-level evidence not in scope) | 7/7 | Machine identities use roles only (FND02-BP10) | Human access is an admin IAM user, not federated (FND02-BP03) |

Denominators come from the frozen manifest: OPS 7, SEC 11, REL 13, PERF 5, COST 10, SUS 4, FND 7 capabilities.

## Per-Question Assessment
Each row is rolled up from its BP rows. Key Evidence gives the BP counts as I/PI/NI/NA/CD plus the worst BP.

| ID | Capability | Status | Risk | Key Evidence |
|---|---|---|---|---|
| OPS01 | Observe from multiple perspectives | Partially Implemented | Medium | 0/2/2/0/0; worst OPS01-BP02 |
| OPS02 | Derive essential insights | Partially Implemented | Medium | 0/1/3/0/2; worst OPS02-BP01 |
| OPS03 | Adopt change flow processes with quality gates | Partially Implemented | High | 0/4/1/0/0; worst OPS03-BP01 |
| OPS04 | Mitigate deployment risks | Partially Implemented | Medium | 0/3/0/0/0; worst OPS04-BP01 |
| OPS05 | Establish workload supportability for production | Partially Implemented | Low | 0/2/0/0/2; worst OPS05-BP01 |
| OPS06 | Create an effective event response | Partially Implemented | High | 0/1/1/0/1; worst OPS06-BP01 |
| OPS07 | Learn and evolve from events | Partially Implemented | Medium | 0/2/0/0/1; worst OPS07-BP03 |
| SEC01 | Securely operate your workload | Partially Implemented | Medium | 1/3/0/0/3; worst SEC01-BP05 |
| SEC02 | Identity management | Partially Implemented | High | 0/5/0/0/0; worst SEC02-BP02 |
| SEC03 | Permissions management | Partially Implemented | Low | 0/2/0/3/0; worst SEC03-BP01 |
| SEC04 | Detection | Partially Implemented | Medium | 0/1/1/0/0; worst SEC04-BP02 |
| SEC05 | Protecting networks | Partially Implemented | Medium | 0/3/1/0/0; worst SEC05-BP03 |
| SEC06 | Protecting compute | Partially Implemented | Medium | 1/3/0/0/1; worst SEC06-BP01 |
| SEC07 | Data classification | Partially Implemented | Medium | 0/3/0/1/0; worst SEC07-BP01 |
| SEC08 | Protecting data at rest | Partially Implemented | Medium | 2/2/0/0/0; worst SEC08-BP04 |
| SEC09 | Protecting data in transit | Partially Implemented | Low | 1/2/0/0/0; worst SEC09-BP02 |
| SEC10 | Incident response | Partially Implemented | Medium | 0/1/0/0/4; worst SEC10-BP03 |
| SEC11 | Application security | Partially Implemented | Medium | 0/3/2/1/2; worst SEC11-BP03 |
| REL01 | Manage service quotas and constraints | Partially Implemented | Medium | 1/2/1/2/0; worst REL01-BP04 |
| REL02 | Plan your network topology | Partially Implemented | Medium | 0/1/0/1/0; worst REL02-BP01 |
| REL03 | Design your workload service architecture | Implemented | - | 3/0/0/0/0 |
| REL04 | Design interactions in a distributed system to prevent failures | Implemented | - | 4/0/0/0/0 |
| REL05 | Design interactions in a distributed system to mitigate or withstand failures | Partially Implemented | High | 1/6/0/0/0; worst REL05-BP02 |
| REL06 | Monitor workload resources | Partially Implemented | High | 0/3/3/0/1; worst REL06-BP03 |
| REL07 | Design your workload to adapt to changes in demand | Partially Implemented | Medium | 1/3/0/0/0; worst REL07-BP02 |
| REL08 | Implement change | Partially Implemented | Medium | 0/4/0/0/1; worst REL08-BP05 |
| REL09 | Back up data | Not Implemented | High | 0/0/3/2/0; worst REL09-BP01 |
| REL10 | Use fault isolation to protect your workload | Partially Implemented | Medium | 2/0/1/0/0; worst REL10-BP03 |
| REL11 | Design your workload to withstand component failures | Partially Implemented | High | 1/4/1/1/0; worst REL11-BP01 |
| REL12 | Test reliability | Partially Implemented | Medium | 0/1/0/0/4; worst REL12-BP03 |
| REL13 | Plan for Disaster Recovery (DR) | Partially Implemented | Medium | 0/2/1/1/1; worst REL13-BP01 |
| PERF01 | Validate workload performance requirements | Partially Implemented | Medium | 0/1/3/0/0; worst PERF01-BP01 |
| PERF02 | Compute and hardware | Partially Implemented | High | 2/2/0/0/1; worst PERF02-BP03 |
| PERF03 | Data management | Partially Implemented | Low | 4/1/0/0/0; worst PERF03-BP03 |
| PERF04 | Networking and content delivery | Partially Implemented | Low | 4/1/0/2/0; worst PERF04-BP01 |
| PERF05 | Monitor, test, and improve workload performance | Partially Implemented | Medium | 0/3/1/0/1; worst PERF05-BP01 |
| COST01 | Practice cloud financial management | Partially Implemented | Low | 1/2/0/0/1; worst COST01-BP02 |
| COST02 | Monitor cost and usage | Partially Implemented | Low | 0/2/0/0/1; worst COST02-BP01 |
| COST03 | Manage the lifecycle of resources | Partially Implemented | Low | 1/2/0/0/0; worst COST03-BP03 |
| COST04 | Plan for data transfer | Implemented | - | 1/0/0/2/0 |
| COST05 | Evaluate cost when selecting services | Partially Implemented | Low | 3/2/0/0/1; worst COST05-BP02 |
| COST06 | Select the correct resource type, size, and number | Partially Implemented | Medium | 2/2/0/0/0; worst COST06-BP01 |
| COST07 | Select the best pricing model | Implemented | - | 2/0/0/1/0 |
| COST08 | Manage demand and supply resources | Partially Implemented | Medium | 1/2/0/0/0; worst COST08-BP02 |
| COST09 | Optimize over time | Partially Implemented | Low | 0/2/0/0/0; worst COST09-BP01 |
| COST10 | Automate operations | Partially Implemented | Low | 0/1/0/0/1; worst COST10-BP01 |
| SUS01 | Measure and monitor sustainability | Partially Implemented | Low | 0/1/2/0/0; worst SUS01-BP01 |
| SUS02 | Optimize resource provisioning | Partially Implemented | Medium | 2/2/0/0/0; worst SUS02-BP03 |
| SUS03 | Enhance workload efficiency | Partially Implemented | Medium | 2/2/0/0/0; worst SUS03-BP03 |
| SUS04 | Optimize data and processing | Partially Implemented | Low | 1/2/0/0/0; worst SUS04-BP01 |
| FND01 | Multi-account environment | Cannot Determine | - | 0/0/0/0/4; org-level evidence not in scope |
| FND02 | Identity and access management | Partially Implemented | Medium | 1/2/1/0/6; worst FND02-BP03 |
| FND03 | Central observability management | Cannot Determine | - | 0/0/0/0/3; org-level evidence not in scope |
| FND04 | Resource and inventory management | Cannot Determine | - | 0/0/0/0/8; org-level evidence not in scope |
| FND05 | Security and compliance | Cannot Determine | - | 0/0/0/0/11; org-level evidence not in scope |
| FND06 | Cloud financial management | Cannot Determine | - | 0/0/0/0/6; org-level evidence not in scope |
| FND07 | Networking and connectivity | Cannot Determine | - | 0/0/0/0/3; org-level evidence not in scope |

## BP Ledger (compact: every in-scope BP)
Status codes: I = Implemented, PI = Partially Implemented, NI = Not Implemented, NA = Not Applicable, CD = Cannot Determine. Risk is shown for gap rows only.

**Operational Excellence (28)**

| BP ID | Status | Risk |
|---|---|---|
| OPS01-BP01 | PI | Medium |
| OPS01-BP02 | NI | Medium |
| OPS01-BP03 | PI | Low |
| OPS01-BP04 | NI | Low |
| OPS02-BP01 | NI | Medium |
| OPS02-BP02 | NI | Medium |
| OPS02-BP03 | CD | - |
| OPS02-BP04 | PI | Low |
| OPS02-BP05 | NI | Low |
| OPS02-BP06 | CD | - |
| OPS03-BP01 | NI | High |
| OPS03-BP02 | PI | Medium |
| OPS03-BP03 | PI | Medium |
| OPS03-BP04 | PI | Low |
| OPS03-BP05 | PI | Medium |
| OPS04-BP01 | PI | Medium |
| OPS04-BP02 | PI | Medium |
| OPS04-BP03 | PI | Low |
| OPS05-BP01 | PI | Low |
| OPS05-BP02 | CD | - |
| OPS05-BP03 | CD | - |
| OPS05-BP04 | PI | Low |
| OPS06-BP01 | NI | High |
| OPS06-BP02 | PI | Low |
| OPS06-BP03 | CD | - |
| OPS07-BP01 | CD | - |
| OPS07-BP02 | PI | Low |
| OPS07-BP03 | PI | Medium |

**Security (52)**

| BP ID | Status | Risk |
|---|---|---|
| SEC01-BP01 | PI | Medium |
| SEC01-BP02 | CD | - |
| SEC01-BP03 | CD | - |
| SEC01-BP04 | I | - |
| SEC01-BP05 | PI | Medium |
| SEC01-BP06 | PI | Medium |
| SEC01-BP07 | CD | - |
| SEC02-BP01 | PI | Medium |
| SEC02-BP02 | PI | High |
| SEC02-BP03 | PI | Medium |
| SEC02-BP04 | PI | Medium |
| SEC02-BP05 | PI | Medium |
| SEC03-BP01 | PI | Low |
| SEC03-BP02 | NA | - |
| SEC03-BP03 | PI | Low |
| SEC03-BP04 | NA | - |
| SEC03-BP05 | NA | - |
| SEC04-BP01 | PI | Medium |
| SEC04-BP02 | NI | Medium |
| SEC05-BP01 | PI | Medium |
| SEC05-BP02 | PI | Low |
| SEC05-BP03 | NI | Medium |
| SEC05-BP04 | PI | Low |
| SEC06-BP01 | PI | Medium |
| SEC06-BP02 | PI | Low |
| SEC06-BP03 | I | - |
| SEC06-BP04 | PI | Low |
| SEC06-BP05 | CD | - |
| SEC07-BP01 | PI | Medium |
| SEC07-BP02 | PI | Low |
| SEC07-BP03 | NA | - |
| SEC07-BP04 | PI | Low |
| SEC08-BP01 | I | - |
| SEC08-BP02 | I | - |
| SEC08-BP03 | PI | Low |
| SEC08-BP04 | PI | Medium |
| SEC09-BP01 | I | - |
| SEC09-BP02 | PI | Low |
| SEC09-BP03 | PI | Low |
| SEC10-BP01 | CD | - |
| SEC10-BP02 | CD | - |
| SEC10-BP03 | PI | Medium |
| SEC10-BP04 | CD | - |
| SEC10-BP05 | CD | - |
| SEC11-BP01 | CD | - |
| SEC11-BP02 | PI | Low |
| SEC11-BP03 | NI | Medium |
| SEC11-BP04 | CD | - |
| SEC11-BP05 | NI | Medium |
| SEC11-BP06 | PI | Low |
| SEC11-BP07 | PI | Medium |
| SEC11-BP08 | NA | - |

**Reliability (63)**

| BP ID | Status | Risk |
|---|---|---|
| REL01-BP01 | PI | Medium |
| REL01-BP02 | NA | - |
| REL01-BP03 | I | - |
| REL01-BP04 | NI | Medium |
| REL01-BP05 | NA | - |
| REL01-BP06 | PI | Low |
| REL02-BP01 | PI | Medium |
| REL02-BP02 | NA | - |
| REL03-BP01 | I | - |
| REL03-BP02 | I | - |
| REL03-BP03 | I | - |
| REL04-BP01 | I | - |
| REL04-BP02 | I | - |
| REL04-BP03 | I | - |
| REL04-BP04 | I | - |
| REL05-BP01 | PI | Low |
| REL05-BP02 | PI | High |
| REL05-BP03 | PI | Low |
| REL05-BP04 | PI | Medium |
| REL05-BP05 | PI | Low |
| REL05-BP06 | I | - |
| REL05-BP07 | PI | Low |
| REL06-BP01 | PI | Medium |
| REL06-BP02 | PI | Medium |
| REL06-BP03 | NI | High |
| REL06-BP04 | NI | Low |
| REL06-BP05 | PI | Low |
| REL06-BP06 | CD | - |
| REL06-BP07 | NI | Low |
| REL07-BP01 | PI | Low |
| REL07-BP02 | PI | Medium |
| REL07-BP03 | I | - |
| REL07-BP04 | PI | Medium |
| REL08-BP01 | PI | Medium |
| REL08-BP02 | PI | Medium |
| REL08-BP03 | CD | - |
| REL08-BP04 | PI | Low |
| REL08-BP05 | PI | Medium |
| REL09-BP01 | NI | High |
| REL09-BP02 | NA | - |
| REL09-BP03 | NI | High |
| REL09-BP04 | NI | Medium |
| REL09-BP05 | NA | - |
| REL10-BP01 | I | - |
| REL10-BP02 | I | - |
| REL10-BP03 | NI | Medium |
| REL11-BP01 | PI | High |
| REL11-BP02 | PI | Medium |
| REL11-BP03 | I | - |
| REL11-BP04 | PI | Medium |
| REL11-BP05 | PI | Medium |
| REL11-BP06 | NI | Medium |
| REL11-BP07 | NA | - |
| REL12-BP01 | CD | - |
| REL12-BP02 | CD | - |
| REL12-BP03 | PI | Medium |
| REL12-BP04 | CD | - |
| REL12-BP05 | CD | - |
| REL13-BP01 | NI | Medium |
| REL13-BP02 | PI | Medium |
| REL13-BP03 | CD | - |
| REL13-BP04 | NA | - |
| REL13-BP05 | PI | Low |

**Performance Efficiency (26)**

| BP ID | Status | Risk |
|---|---|---|
| PERF01-BP01 | NI | Medium |
| PERF01-BP02 | PI | Low |
| PERF01-BP03 | NI | Medium |
| PERF01-BP04 | NI | Medium |
| PERF02-BP01 | I | - |
| PERF02-BP02 | PI | Medium |
| PERF02-BP03 | PI | High |
| PERF02-BP04 | I | - |
| PERF02-BP05 | CD | - |
| PERF03-BP01 | I | - |
| PERF03-BP02 | I | - |
| PERF03-BP03 | PI | Low |
| PERF03-BP04 | I | - |
| PERF03-BP05 | I | - |
| PERF04-BP01 | PI | Low |
| PERF04-BP02 | I | - |
| PERF04-BP03 | NA | - |
| PERF04-BP04 | I | - |
| PERF04-BP05 | I | - |
| PERF04-BP06 | I | - |
| PERF04-BP07 | NA | - |
| PERF05-BP01 | PI | Medium |
| PERF05-BP02 | PI | Medium |
| PERF05-BP03 | NI | Low |
| PERF05-BP04 | PI | Low |
| PERF05-BP05 | CD | - |

**Cost Optimization (33)**

| BP ID | Status | Risk |
|---|---|---|
| COST01-BP01 | CD | - |
| COST01-BP02 | PI | Low |
| COST01-BP03 | I | - |
| COST01-BP04 | PI | Low |
| COST02-BP01 | PI | Low |
| COST02-BP02 | PI | Low |
| COST02-BP03 | CD | - |
| COST03-BP01 | PI | Low |
| COST03-BP02 | I | - |
| COST03-BP03 | PI | Low |
| COST04-BP01 | NA | - |
| COST04-BP02 | NA | - |
| COST04-BP03 | I | - |
| COST05-BP01 | PI | Low |
| COST05-BP02 | PI | Low |
| COST05-BP03 | I | - |
| COST05-BP04 | I | - |
| COST05-BP05 | I | - |
| COST05-BP06 | CD | - |
| COST06-BP01 | PI | Medium |
| COST06-BP02 | I | - |
| COST06-BP03 | I | - |
| COST06-BP04 | PI | Low |
| COST07-BP01 | I | - |
| COST07-BP02 | I | - |
| COST07-BP03 | NA | - |
| COST08-BP01 | PI | Low |
| COST08-BP02 | PI | Medium |
| COST08-BP03 | I | - |
| COST09-BP01 | PI | Low |
| COST09-BP02 | PI | Low |
| COST10-BP01 | PI | Low |
| COST10-BP02 | CD | - |

**Sustainability (14)**

| BP ID | Status | Risk |
|---|---|---|
| SUS01-BP01 | NI | Low |
| SUS01-BP02 | NI | Low |
| SUS01-BP03 | PI | Low |
| SUS02-BP01 | PI | Low |
| SUS02-BP02 | I | - |
| SUS02-BP03 | PI | Medium |
| SUS02-BP04 | I | - |
| SUS03-BP01 | PI | Medium |
| SUS03-BP02 | I | - |
| SUS03-BP03 | PI | Medium |
| SUS03-BP04 | I | - |
| SUS04-BP01 | PI | Low |
| SUS04-BP02 | PI | Low |
| SUS04-BP03 | I | - |

**Cloud Foundations (45)**: every BP is CD (org-level evidence not in scope) except the four listed first.

| BP ID | Status | Risk |
|---|---|---|
| FND02-BP03 | NI | Medium |
| FND02-BP05 | PI | Medium |
| FND02-BP08 | PI | Medium |
| FND02-BP10 | I | - |
| FND01-BP01, FND01-BP02, FND01-BP03, FND01-BP04 | CD | - |
| FND02-BP01, FND02-BP02, FND02-BP04, FND02-BP06, FND02-BP07, FND02-BP09 | CD | - |
| FND03-BP01, FND03-BP02, FND03-BP03 | CD | - |
| FND04-BP01, FND04-BP02, FND04-BP03, FND04-BP04, FND04-BP05, FND04-BP06, FND04-BP07, FND04-BP08 | CD | - |
| FND05-BP01, FND05-BP02, FND05-BP03, FND05-BP04, FND05-BP05, FND05-BP06, FND05-BP07, FND05-BP08, FND05-BP09, FND05-BP10, FND05-BP11 | CD | - |
| FND06-BP01, FND06-BP02, FND06-BP03, FND06-BP04, FND06-BP05, FND06-BP06 | CD | - |
| FND07-BP01, FND07-BP02, FND07-BP03 | CD | - |

Evidence ledger: `aws-well-architected-review-ledger/` (69 shard files, `spot-check.md`, `index.md`)

## Critical and High Risk Findings
No Critical findings. There are 6 High findings, and they cover all 9 High gap rows.

### H1 [Security] Deploys use an administrator IAM user with long-term access keys
- **BPs**: SEC02-BP02 (High), SEC02-BP04, FND02-BP03, FND02-BP05 (Medium)
- **Description**: Every deploy, key change and teardown runs from the operator's laptop through the default boto3 session. That session is an administrator IAM user (name redacted), which has full admin rights and static access keys. A leaked key or a compromised laptop gives an attacker the whole account, not just this workload. Machine identities are fine: they all use roles.
- **BP text**: "Developers use long-term access keys from IAM users instead of requesting temporary credentials through federation." (SEC02-BP02 anti-pattern)
- **Evidence**: [Verified live] sts get-caller-identity returns an administrator IAM user (name redacted); scripts/mvm.py:145 (default session); router/router.py:381-390 (roles and 60-min MicroVM tokens)
- **Impact**: Impact Severe, Likelihood Medium → High
- **Recommendation**: Enable IAM Identity Center. Create a deploy-only permission set covering CloudFormation, Lambda, the artifacts bucket and the MicroVM APIs. Use `aws configure sso`, then deactivate the admin user's access keys. Later, deploy from CI through GitHub OIDC.
- **Effort**: Low (about 1 hour) · **Services**: IAM Identity Center, IAM, AWS STS

### H2 [Reliability] No per-key throttle or bulkhead: one key can take the whole pool
- **BPs**: REL05-BP02 (High), REL10-BP03, COST08-BP02, REL05-BP04 (Medium)
- **Description**: The only limits are global: reserved concurrency 20 and MAX_QUEUE 8 per MicroVM. Every key shares one queue and a pool of at most 2 MicroVMs, and each MicroVM runs one request at a time. One busy client, or a leaked team key, can fill every slot. Everyone else then gets 429/503, or waits up to 120 s plus 150 s.
- **BP text**: "Rate limiting on a per-IP-address basis is missing." (REL05-BP02); "Applying uniform throttling or buffering across all requests, ignoring the differing priorities of workloads and clients." (COST08-BP02)
- **Evidence**: infra/router.yaml:142; router/router.py:101-118, 300-343, 326-327, 427, 476; microvm/app.py:121-123
- **Impact**: Impact Moderate, Likelihood High (free public endpoint, keys shared per team) → High
- **Recommendation**: Add a per-key token bucket and an in-flight cap (for example 2) in DynamoDB. Use an atomic UpdateItem with a per-minute counter and a lease count, and return 429 with retry-after before a request is queued. Lower MAX_QUEUE so that queue wait stays within the client timeout.
- **Effort**: Medium (1-2 days) · **Services**: AWS Lambda, Amazon DynamoDB

### H3 [Operational Excellence / Reliability] No alarms or notifications anywhere in the workload
- **BPs**: OPS06-BP01, REL06-BP03, REL11-BP01 (High), REL11-BP06 (Medium)
- **Description**: The only template defines no CloudWatch alarm, metric filter or SNS topic, and the CLI creates none. Router 5xx, throttles, `launch-failed` (MicroVM memory quota) and self-healing events reach the logs only. Nobody is told when the endpoint breaks or heals.
- **BP text**: "Teams run workloads without alarms, so problems surface only when customers complain." (REL11-BP01 anti-pattern)
- **Evidence**: infra/router.yaml:66-205 (I checked the whole template); router/router.py:160, 270-273, 286 (log-only events)
- **Impact**: Impact Moderate, Likelihood High → High
- **Recommendation**: In router.yaml, add an SNS topic with an email subscription. Add alarms on router Errors and Throttles, and metric filters for status>=500, event=launch-failed and event=forget reason=terminated. Add a p90 Duration alarm. Everything stays in the same stack.
- **Effort**: Low (half a day) · **Services**: Amazon CloudWatch, Amazon SNS

### H4 [Performance Efficiency] Model served in fp32 (~9 GB) on a 4 GB baseline; bf16 unused
- **BPs**: PERF02-BP03 (High), SUS03-BP01, SUS03-BP03, SUS02-BP03 (Medium)
- **Description**: The model loads with no dtype, so it runs in fp32 and takes about 9 GB. MicroVMs start at 4 GB and must burst to 16 GB. `/info` already reports bf16 support on the Graviton host. Halving the precision would roughly halve the memory footprint. It would likely cut eval time and the cost per decision too, and it could allow a smaller memory setting.
- **BP text**: "Teams add instances to absorb high CPU load without profiling for avoidable software overhead." (PERF02-BP03); "Implementing unnecessarily high precision for all operations regardless of user needs." (SUS02-BP03)
- **Evidence**: microvm/app.py:114, 121-123, 207-209; scripts/mvm.py:59-60
- **Impact**: Impact Moderate, Likelihood High (applies to every request) → High
- **Recommendation**: Load the model with `torch_dtype=torch.bfloat16`. Check that answers match fp32 on the README request set. Re-run `mvm.py loadtest` and compare p50/p90 and memory. If the footprint drops, lower MEMORY_MIB.
- **Effort**: Low (a few hours plus a rebuild) · **Services**: Lambda MicroVMs (Graviton)

### H5 [Reliability] API key table has no PITR, backup or retain policy
- **BPs**: REL09-BP01, REL09-BP03 (High), REL09-BP04, SEC08-BP04 (Medium)
- **Description**: PoolTable holds every issued API key hash. Point-in-time recovery is off, and there is no DeletionPolicy or UpdateReplacePolicy. `mvm.py destroy`, an accidental stack delete, or a replacement-causing template change would wipe every community key with no way to restore it. No RPO is stated.
- **BP text**: "Teams use resources that support automated backup but leave those backups out of their automation." (REL09-BP03); "Teams operate without a defined RPO, or the backup frequency cannot meet the RPO." (REL09-BP01)
- **Evidence**: infra/router.yaml:67-76; scripts/mvm.py:615-619
- **Impact**: Impact Severe (all callers locked out, keys must be reissued), Likelihood Medium → High
- **Recommendation**: Set `PointInTimeRecoverySpecification: {PointInTimeRecoveryEnabled: true}` and `DeletionPolicy`/`UpdateReplacePolicy: Retain` on PoolTable. Then restore once to a new table name and run `keys ls` against it.
- **Effort**: Low (3 template lines plus one restore test) · **Services**: Amazon DynamoDB PITR, AWS CloudFormation

### H6 [Operational Excellence / Security] No version control, pipeline, tests or code review
- **BPs**: OPS03-BP01 (High); OPS03-BP02, OPS03-BP03, SEC11-BP03, SEC11-BP05, SEC11-BP07, REL08-BP05, OPS07-BP03 (Medium)
- **Description**: The project directory is not a git repository. Code, templates and the operational knowledge in docstrings exist only on one workstation, and that workstation pushes its working copy straight to production. There are no unit tests for the pool logic, no template lint, no SAST or SCA, and no second reviewer. A lost laptop means losing the source of truth.
- **BP text**: "Teams store code only on local workstations, so work is lost when a machine fails and no one can trace where the change came from." (OPS03-BP01 anti-pattern)
- **Evidence**: [Verified live] no .git; scripts/mvm.py:253-276, 353-383, 691-713, 780-807; requirements.in:2 refers to a README that does not exist
- **Impact**: Impact Severe, Likelihood Medium → High
- **Recommendation**: Run `git init` and push to the planned GitHub repo, with `.env.decider` ignored. Protect main with required reviews. Add a GitHub Actions job that runs ruff, pytest for choose/launch_if/maintain, cfn-lint, cfn-guard, bandit and pip-audit, then deploys through `mvm.py router` with an OIDC role.
- **Effort**: Medium (2-3 days, phased) · **Services**: GitHub Actions with IAM OIDC, AWS CloudFormation

## Medium Risk Findings
Every Medium finding is Impact Moderate, Likelihood Medium unless stated otherwise.

- **M1 [Security] API keys never expire and have no last-used record** (SEC02-BP03, SEC02-BP05, FND02-BP08). "Teams hold long-term credentials without rotating them on any schedule." Key items carry only `created_at` (scripts/mvm.py:810-838). Add `expires_at` (DynamoDB TTL), have `authenticate()` reject expired keys, and record `last_used` so `keys ls` can flag stale keys. Effort: Low.
- **M2 [Security / Reliability] Public function URL with no CloudFront or WAF, and CORS `*`** (SEC05-BP03, REL02-BP01). "Teams operate without a baseline of normal traffic, so anomalies go unnoticed." See infra/router.yaml:161-187 and L167. Front the URL with CloudFront plus AWS WAF (managed common rules and a per-IP rate-based rule) using OAC for Lambda URLs. Effort: Medium.
- **M3 [Security] Pool MicroVMs launched with ALL_INGRESS** (SEC05-BP01). "Teams expose internal components directly to the internet because no boundary separates public and private resources." scripts/mvm.py:156-158 and 792 set this; the only gate is the auth token (router/router.py:399-401). Use a narrower ingress connector if Lambda MicroVMs offer one. This is unverified: check the service docs. Effort: Low to Medium.
- **M4 [Security] Rejected requests and source IPs are not logged; no security metrics** (SEC04-BP01, SEC04-BP02). "Teams enable logging on some components but leave others silent, which creates blind spots during investigations." 401 and 404 responses leave no log line (router/router.py:476-480). Log `sourceIp` plus a key-hash prefix on 401/404/429, add metric filters and alarms, and raise retention to at least 90 days. Effort: Low.
- **M5 [Security] Bucket, MicroVM IAM roles and log group are created by boto3, not IaC** (SEC01-BP05). "Teams change standard security controls manually through a console or command line." scripts/mvm.py:188-250 and 357-370 create these. Move them into a CloudFormation stack (bucket encryption, versioning, TLS-only policy) and check it with cfn-guard. Effort: Medium.
- **M6 [Security] Experiments and production share one account** (SEC01-BP01). "Development, staging, and production share one account, so a change in one environment affects the others." Debug MicroVMs (`run`) and the production pool share one account and image (scripts/mvm.py:143-169, 431-459). Use a separate sandbox account, or at least a separate image name. Effort: High.
- **M7 [Security] No threat model or principal inventory** (SEC01-BP06, SEC02-BP01). "Teams rely on unstructured, one-off reviews to find threats in complex systems." Threat-aware choices sit only in code comments (infra/router.yaml:172; microvm/app.py:8-9). Write a one-page STRIDE model (key leakage, noisy neighbour, flood, cost exhaustion) and a principal table. Effort: Low.
- **M8 [Security] Dependencies are never scanned; no scheduled image rebuild** (SEC06-BP01, OPS03-BP05). "Teams ignore application dependencies when assessing a finding, so the true scope of impact stays hidden." About 50 pinned packages are never scanned (microvm/requirements.txt). Run pip-audit in CI and monthly, rebuild the image monthly, and enable Inspector Lambda scanning. Effort: Low.
- **M9 [Security] No data classification or acceptable-use statement** (SEC07-BP01). "Architecture and operations documentation omits the sensitivity of the data the workload processes." Callers send free text (scripts/mvm.py:94-139). Publish a short policy: requests are processed in memory and never stored, and callers must not send secrets. Effort: Low.
- **M10 [Security] No incident playbooks** (SEC10-BP03). "Teams respond to each incident from scratch, repeating investigation work under pressure." Containment tooling exists (`keys revoke`, scripts/mvm.py:822-826). Write three short playbooks: leaked key, abusive caller, cost spike. Effort: Low.
- **M11 [Reliability] Health is judged by MicroVM state, and there is a single base MicroVM** (REL07-BP02, REL11-BP02, REL11-BP04, REL11-BP05). "Health checks confirm only that a process is running, not that it can serve requests correctly." A RUNNING MicroVM that returns 5xx stays in rotation (router/router.py:413), and with MinVms 1, recovery needs RunMicrovm. Probe `GET /health` in maintain() and run MinVms 2 during events. Effort: Medium.
- **M12 [Reliability] MicroVM memory quota is not monitored** (REL01-BP01, REL01-BP04). "Teams set no monitoring for quota thresholds and discover exhaustion only when an operation fails." It shows up only as `launch-failed` (router/router.py:270-273). Alarm on that pattern and document the quota value. Effort: Low.
- **M13 [Reliability] No RTO/RPO or recovery strategy** (REL13-BP01, REL13-BP02). "Recovery is left to be improvised when a disaster occurs, with no strategy defined in advance." No objective is stated anywhere in scope. State best-effort objectives (for example RTO 1 h, RPO seconds with PITR) and document the rebuild steps. Effort: Low.
- **M14 [Reliability / Performance] Load tests have no KPI gates or breaking point** (REL07-BP04, REL12-BP03, PERF05-BP02, REL08-BP02). "Performance requirements are undefined, so tests have no pass or fail criteria." See scripts/mvm.py:865-902. Add `--p90-target` and `--max-error-rate` flags that exit non-zero, run steps of 1/2/4/8/16 clients, and smoke-test after every deploy. Effort: Low.
- **M15 [Operational Excellence] No metrics, dashboard or canary** (OPS01-BP01, OPS01-BP02, OPS02-BP02, REL06-BP01, REL06-BP02, PERF02-BP02, PERF05-BP01). "Teams depend on production traffic and simple health checks to judge workload state." Telemetry is JSON logs only (router/router.py:440-441). Emit EMF metrics (latency, queue, status, per key, lock wait, eval time), add a CloudWatch dashboard and a Synthetics canary. Effort: Medium.
- **M16 [Performance] No quantified performance requirements or KPIs** (PERF01-BP01, PERF01-BP03, PERF01-BP04, OPS02-BP01). "Teams state performance goals in qualitative terms without quantifiable targets that can be tested." See infra/router.yaml:31. Write 2-3 targets, such as p90 under X s at 6 clients, under 1% 5xx, and a cost per 1k decisions. Effort: Low.
- **M17 [Operational Excellence] Router deploys go to all traffic at once, with no rollback** (OPS04-BP01, OPS04-BP02, REL08-BP01). "Teams deploy a change to all of production at once, so a defect reaches every customer at the same time." `$LATEST` is replaced in place (infra/router.yaml:136-139). Publish a version and alias, add a post-deploy smoke test and an `mvm.py rollback` command. Effort: Medium.
- **M18 [Cost] The cost model covers only MicroVM compute** (COST06-BP01). "Sizing resources without benchmarking against predicted load." Only an hourly MicroVM estimate exists (scripts/mvm.py:62-64, 180-182). Have loadtest print MicroVM-seconds, router GB-s, DynamoDB requests and the cost per 1k decisions. Effort: Low.

## Low Risk Findings
| ID | Pillar | Title | Recommendation |
|---|---|---|---|
| L1 | Security | Lambda trust policies lack aws:SourceAccount; no Access Analyzer (SEC03-BP01, SEC03-BP03) | Add SourceAccount/SourceArn conditions; enable IAM Access Analyzer |
| L2 | Security | Artifact bucket has no TLS-only policy; controls set once (SEC09-BP02, SEC08-BP03) | Deny `aws:SecureTransport=false`; add Config rules for S3 public read and DynamoDB PITR |
| L3 | Security | Keys are issued per team, not per person or app (SEC09-BP03) | Issue one key per person or app so misuse is attributable |
| L4 | Security | MicroVMs keep internet egress; no template checks (SEC05-BP02, SEC05-BP04) | Drop egress if supported (weights are baked in); run cfn-guard in CI |
| L5 | Security | Unhashed locks, tag-pinned base image, no signing (SEC06-BP02, SEC06-BP04, SEC11-BP06, OPS04-BP03) | `pip-compile --generate-hashes`, pin the base image by digest, rebuild monthly |
| L6 | Security | No written secure-coding guideline (SEC11-BP02) | Adopt OWASP API Top 10; run bandit/semgrep in CI |
| L7 | Security / Cost / Sustainability | Artifacts and router zips kept forever; keys never expire (SEC07-BP02, SEC07-BP04, COST03-BP01, COST03-BP03, SUS04-BP01) | Add an S3 lifecycle rule (90 days) and a key TTL; tag pool MicroVMs |
| L8 | Reliability | Degraded paths untested; botocore uses default timeouts; levers need a redeploy (REL05-BP01, REL05-BP03, REL05-BP05, REL05-BP07) | Add failure tests, a botocore Config with short timeouts, and documented levers |
| L9 | Reliability | Quota headroom for replacements not documented (REL01-BP06) | Keep the MicroVM memory quota at least (MaxVms + 1) x 4 GB |
| L10 | Ops / Reliability | 7-day logs, no request id or tracing, no saved queries (REL06-BP04, REL06-BP05, REL06-BP07, OPS01-BP03, OPS01-BP04, OPS02-BP04, OPS02-BP05) | 30-90 day retention, a request id across router and MicroVM, Logs Insights query definitions |
| L11 | Reliability | Imperative resources drift outside IaC (REL07-BP01, REL08-BP04) | Same change as M5 |
| L12 | Reliability | Rebuild-from-scratch path untested (REL13-BP05) | Do one timed rebuild into a second region and record it |
| L13 | Operational Excellence | Manual trigger, no written runbooks, no tests for maintain() (OPS03-BP04, OPS05-BP01, OPS05-BP04, OPS06-BP02, OPS07-BP02) | Deploy from CI, add a README Operations section, record deploys next to loadtests |
| L14 | Performance | No ADRs, no DynamoDB timing, a new TLS connection per request, no update cadence (PERF01-BP02, PERF03-BP03, PERF04-BP01, PERF05-BP03, PERF05-BP04) | Reuse connections per MicroVM, log DynamoDB time, add Dependabot and short ADRs |
| L15 | Cost | One tag only; no cost target, per-key usage or review cadence (COST01-BP02, COST01-BP04, COST02-BP01, COST02-BP02, COST05-BP01, COST05-BP02, COST06-BP04, COST08-BP01, COST09-BP01, COST09-BP02, COST10-BP01) | Tag the bucket, log group and pool MicroVMs; set a monthly cost ceiling; quarterly review |
| L16 | Sustainability | No resource-per-decision metric; router idles while waiting; region carbon not weighed (SUS01-BP01, SUS01-BP02, SUS01-BP03, SUS02-BP01, SUS04-BP02) | Report MicroVM GB-s per 1k decisions; keep the queue short; record the region decision |

## Cross-Pillar Trade-offs
1. **Idle cost vs failover headroom.** The cost and sustainability design is MinVms 1, idle suspend, and burst MicroVMs that terminate (COST08-BP03 Implemented, SUS02-BP04 Implemented). That design is what leaves recovery dependent on a control-plane launch (REL11-BP04: "Recovery depends on control plane scaling to replace impaired components because capacity was not pre-provisioned."). **Resolution:** keep MinVms 1 off-hours and raise it to 2 for scheduled community events. A suspended spare costs little and turns recovery into a resume.
2. **Precision vs everything (H4).** fp32 hurts performance (PERF02-BP03), cost (COST06-BP01) and sustainability (SUS02-BP03: "Implementing unnecessarily high precision for all operations regardless of user needs.") all at once. The only thing at risk from a change is answer stability. **Resolution:** move to bf16 behind a fixed request-set comparison. This is the change that moves three pillars, and it is the one to measure for the before/after.
3. **Shared free access vs fairness and security (H2, M1, M2).** One shared pool and team-level keys maximise utilisation (COST06-BP04). They also let one caller starve everyone and make misuse hard to attribute (REL05-BP02: "Rate limiting on a per-IP-address basis is missing."; SEC09-BP03: "Teams reuse the same authentication credentials across multiple users or entities."). **Resolution:** per-key token bucket and in-flight cap first, which costs nothing in idle spend. Then per-person keys with expiry. Add WAF when the endpoint is announced publicly, because WAF adds a fixed monthly cost.
4. **Operator speed vs control (H1, H6).** Running everything from one laptop with an admin key is the fastest path for a single builder (COST10-BP01 Partially Implemented). It is also the root cause behind the security, operations and reliability gaps: no history, no review and no recovery of the source (OPS03-BP01: "Teams store code only on local workstations, so work is lost when a machine fails and no one can trace where the change came from."). **Resolution:** git plus a single CI job with an OIDC role. That keeps one-command deploys and removes standing admin access.

## Prioritize Improvements — Eisenhower Matrix

Not all findings should be addressed at once. Focus on a selected number of issues that make the most business impact and are easiest to implement. Then iterate.

        HIGH IMPORTANCE
             │
   ┌─────────┼─────────┐
   │  DO     │  PLAN   │
   │  FIRST  │         │
   │         │         │
───┼─────────┼─────────┼───
   │         │         │
   │DELEGATE │  DEFER  │
   │         │         │
   └─────────┼─────────┘
             │
        LOW IMPORTANCE
   LOW EFFORT    HIGH EFFORT

| Quadrant | Action | Findings |
| ---------- | -------- | ---------- |
| **Do First** (High Importance, Low Effort) | Implement immediately | H5, H3, H4, H2, H1, M1, M4 |
| **Plan** (High Importance, High Effort) | Schedule in roadmap, break into phases | H6, M2, M5, M11, M15, M17 |
| **Delegate** (Low Importance, Low Effort) | Batch together, assign to available team member | M7, M8, M9, M10, M12, M13, M14, M16, M18, L1-L15 |
| **Defer** (Low Importance, High Effort) | Revisit in next iteration | M3, M6, L16 |

### Solution Characteristics
- **SMART goal**: each Do First and Plan item below has a measurable done-state and a date.
- **Owner**: the workload operator, a single builder. Delegate items suit a second community maintainer.
- **Simple over complex**: every item uses a property of a resource that already exists (PITR, alarms, a dtype flag, a DynamoDB counter) before any new service.
- **Two-way door decisions**: bf16, per-key limits and MinVms are parameters you can revert in one deploy. WAF and CloudFront can be removed without changing the router.
- **Pattern-based**: alarms, the PITR table and the CI job are CloudFormation and workflow code you can reuse for the next MicroVM endpoint.

## Prioritized Remediation Plan

### Quick Wins (< 1 week) — "Do First" quadrant
| Finding | Action | SMART Goal | Owner Suggestion | Effort |
| --------- | -------- | ----------- | ----------------- | -------- |
| H5 | PITR plus Retain policies on PoolTable; one restore test | PITR enabled and a restored table verified with `keys ls` by Dec 1 2026 | Operator | 1 h |
| H3 | SNS topic plus alarms (Errors, Throttles, 5xx, launch-failed, p90) in router.yaml | A test 5xx triggers an email within 5 min, by Dec 1 2026 | Operator | 4 h |
| H4 | Load the model in bf16 and re-run loadtest | p50/p90 and cost per 1k decisions recorded before and after in review/; answers match on the README set; by Dec 1 2026 | Operator | 3 h plus rebuild |
| H2 | Per-key token bucket and in-flight cap (2) returning 429 | Under 2 concurrent clients on one key, the second key still gets 200s in loadtest; within 1 week | Operator | 1-2 days |
| H1 | IAM Identity Center with a deploy permission set; deactivate admin keys | No active access keys on the admin IAM user; deploys run under SSO; within 1 week | Operator | 1 h |
| M1 | expires_at and last_used on keys | Expired keys rejected; `keys ls` shows age; within 1 week | Operator | 2 h |
| M4 | Log 401/404/429 with sourceIp; metric filters | A 401 burst raises an alarm; within 1 week | Operator | 2 h |

### Foundation (1-4 weeks) — "Plan" quadrant
| Finding | Action | Phases | Effort | Dependencies |
| --------- | -------- | -------- | -------- | -------------- |
| H6 | git, GitHub, CI with OIDC deploy | 1: repo and README; 2: tests and lint; 3: deploy job | 2-3 days | H1 (deploy role) |
| M15 | EMF metrics, dashboard, Synthetics canary | 1: metrics; 2: dashboard; 3: canary | 1-2 days | H3 |
| M17 | Router alias, smoke test, `mvm.py rollback` | 1: alias; 2: smoke test; 3: rollback | 1 day | H6 |
| M11 | `/health` probe in maintain(); MinVms 2 on event days | 1: probe; 2: event schedule | 1 day | H3 |
| M5 | Move the bucket, roles and log group into CloudFormation | 1: template; 2: import existing resources | 1-2 days | H6 |

### Strategic (1-3 months) — "Plan" quadrant (complex)
| Finding | Action | Phases | Effort | Dependencies |
| --------- | -------- | -------- | -------- | -------------- |
| M2 | CloudFront + WAF (rate-based, managed rules) in front of the URL, custom domain | 1: CloudFront with OAC; 2: WAF in count mode; 3: block mode | 2-3 days | H2, M4 |

### Delegate (batch & assign) — "Delegate" quadrant
| Finding | Action | Owner Suggestion | Effort |
| --------- | -------- | ----------------- | -------- |
| M7, M9, M10, M13, M16 | One README pass: threat model, data policy, playbooks, RTO/RPO, KPIs | Second maintainer | 1 day |
| M8, L5, L6 | pip-audit, hashed locks, bandit in CI, monthly rebuild | Second maintainer | half a day |
| M12, M14, M18 | Quota alarm, KPI gates in loadtest, cost per 1k decisions in loadtest | Operator | half a day |
| L1-L4, L7-L15 | Batch the template and logging properties: trust conditions, TLS policy, lifecycle rules, retention, tags, connection reuse | Second maintainer | 1-2 days |

### Deferred — Revisit Next Iteration
- **M6** (separate accounts): worthwhile once a second maintainer or a staging stack exists. Today a separate image name gives most of the isolation.
- **M3** (narrower MicroVM ingress): depends on which connectors Lambda MicroVMs offer. The router already gates MicroVMs with a port-scoped token.
- **L16** (sustainability dashboard): the resource-per-decision metric from M18 covers most of the value.

## Next Steps
1. Enable PITR and the Retain policies on PoolTable, deploy with `mvm.py router`, and do one restore test (H5).
2. Record the baseline: `mvm.py loadtest` output (p50/p90) and cost per 1k decisions into review/baseline.txt. Then switch the model to bf16, rebuild, and record the same numbers. This is the measured before/after for the hackathon (H4).
3. Add the SNS topic and the five alarms to router.yaml and test them with a forced 5xx (H3).
4. Add the per-key token bucket and in-flight cap, and prove with a two-key loadtest that one key cannot starve another (H2).
5. Switch your own access to IAM Identity Center and deactivate the admin user's keys, then `git init` and push before re-running this review into review/after.md (H1, H6).
