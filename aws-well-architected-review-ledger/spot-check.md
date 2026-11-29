# Spot-check — run 20261129T173410Z-m7q2 — CONFIDENTIAL
Sample: first BP of S01, S14, S21, S28, S35, S42, S49, S56, S63, S69 (fixed size 10). Each page re-read with aws___read_documentation and compared with its ledger row.

| BP | Shard | ledger total_length | re-read total_length | end_index = total, truncated false | tail_quote found verbatim | result |
|---|---|---|---|---|---|---|
| SEC02-BP01 | S01 | 8083 | 8083 | yes | yes | pass |
| REL06-BP01 | S14 | 6580 | 6580 | yes | yes | pass |
| OPS04-BP01 | S21 | 8808 | 8808 | yes | yes | pass |
| SEC07-BP01 | S28 | 5454 | 5454 | yes | yes | pass |
| REL04-BP01 | S35 | 7483 | 7483 | yes | yes | pass |
| REL12-BP01 | S42 | 6446 | 6446 | yes | yes | pass |
| COST02-BP01 | S49 | 7318 | 7318 | yes | yes | pass |
| SUS01-BP01 | S56 | 5745 | 5745 | yes | yes | pass |
| FND04-BP05 | S63 | 9669 | 9669 | yes | yes | pass |
| FND07-BP01 | S69 | 13547 | 13547 | yes | yes | pass |

Spot-check: 10 of 10 passed; 0 mismatches.
