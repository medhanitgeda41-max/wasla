# Implementation plan
Written after reading every uploaded file and measuring the Milestone 3 server (`node tests/baseline-m3.mjs`). Live status: [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## What already existed
Visitor app (camera, on-phone model, Groq check, bins, points, orders, offline queue, Arabic/English), guard app (alerts, map, bins, EAD report), municipality page (totals, alerts, map), one Cloudflare Worker, Firebase Realtime Database, vouchers with a code, shop actions on the server (the shop website itself was not uploaded).

## Weak points found by testing Milestone 3
| Found | Measured result |
| --- | --- |
| 50 points redeemed three times at once | 3 vouchers given |
| One clean-up finished three times at once | paid 2 times |
| Same photo with a changed phone fingerprint | accepted as new |
| Public demo code `2026` | could delete a real report |
| Shared guard code | had full admin rights (add or remove guards) |
| AI text says "broken glass" but "safe: yes" | visitor told to pick it up |
| AI down, phone model 61% sure | visitor told it is safe |
| AI down, unknown item | could not be reported at all |
| AI service hangs | request waits with no time limit |
| "Confidence" | a number invented by the language model |

## Order of work, dependencies, risks
| Priority | Work | Depends on | Main risk |
| --- | --- | --- | --- |
| 0 | Baseline, repository, fake database for tests | - | fake database is not Firebase |
| 1 | Safety rules, duplicates, points ledger, vouchers, clean-up checks, GPS | transactions (ETag) | old data must keep working |
| 2 | Municipality analysis, map, advice, Arabic, PDF, design | new saved fields | small numbers look like trends |
| 3 | Offline, sensors, costs, speed | Priority 1 | CPU limit on the free Cloudflare plan |
| 4 | Tests, documents, demo | all | real AI cannot be measured without a key |

Data changes are only **additions**: no field is renamed or removed, nothing is deleted, and the old Worker can be put back.

## Testing needed
Server tests for every rule, browser tests for scenarios A-H, a duplicate measurement on real photos, and a short live check after deployment ([TESTING_REPORT.md](TESTING_REPORT.md)).
