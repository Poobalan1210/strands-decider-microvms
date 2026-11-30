# Spot-check — run 20261130T104047Z-r2v5 — CONFIDENTIAL
Fixed sample: first BP of S01, S14, S21, S28, S35, S42, S49, S56, S63, S69 (positions ceil(i x 69 / 10) for i = 2..10, plus S01). No web_fetch or page_unreadable rows exist. Pages re-read with aws___read_documentation on 2026-11-30.

| BP ID | shard | outcome quote found | tail quote found | total_length row / now | pass |
|---|---|---|---|---|---|
| SEC02-BP01 | S01 | yes | yes | 8083 / 8083 | pass |
| REL05-BP01 | S14 | yes | yes | 6816 / 6816 | pass |
| SEC11-BP01 | S21 | yes | yes | 7217 / 7217 | pass |
| OPS07-BP01 | S28 | yes | yes | 11401 / 11401 | pass |
| SEC11-BP05 | S35 | yes | yes | 5346 / 5346 | pass |
| REL08-BP01 | S42 | yes | yes | 6937 / 6937 | pass |
| COST01-BP01 | S49 | yes | yes | 6854 / 6854 | pass |
| SUS01-BP01 | S56 | yes | yes | 5745 / 5745 | pass |
| FND04-BP05 | S63 | yes | yes | 9669 / 9669 | pass |
| FND07-BP01 | S69 | yes | yes | 13547 / 13547 | pass |

Totals: 10 sampled, 10 passed, 0 failed, 0 unreadable, 0 shards redone. The sample detects quotes that are not on the page; it does not detect every slip. Agent-checked, not machine-verified.
