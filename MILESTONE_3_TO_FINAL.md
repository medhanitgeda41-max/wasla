# From Milestone 3 to the final
Evidence is in this repository. "Tests" are automatic, with scripted AI and a fake database.

| Feature | Milestone 3 | Final | Technical improvement | Evidence | Test result |
| --- | --- | --- | --- | --- | --- |
| Waste types | 4 groups | 29 types, "cup" and "not certain" | fixed answer form | `WASTE_RISK`, `CHECK_PROMPT` | rules pass; **AI accuracy unknown** then and now |
| AI reliability | no time limit, invented confidence | 15 s limit, one retry, no invented number | `vision`, `decide` | `tests/unit` | 4 failure kinds pass |
| Danger | AI decided | fixed rules above the AI, report without photo | `assessSafety`, `report.manual` | `tests/unit`, `tests/hazards` | 13 danger cases pass |
| Same photo twice | fingerprint sent by the phone | made by the server, 13 edits | `findDuplicate` | TESTING_REPORT | 96.3% found, 0.25% wrong |
| Clean-up check | could be paid twice | paid once, 6 states, person can decide | `txn`, `ledger` | `tests/integration` | 10 at once: 1 payment |
| Place | refused when GPS is weak | signed sticker or a person | `collect.finish` | `tests/geolocation` | 10 right, 10 wrong places pass |
| Rewards | 3 vouchers for 50 points possible | one, with budget, expiry, shop app | `issueVoucher`, `sh.use` | `tests/rewards` | 15 pass |
| Municipality | 1 page, 6 numbers, fixed kg | 9 pages, comparison, places, advice | `m.data` | screenshots, browser test | pass |
| Arabic | visitor and guard | all four apps and PDF | right-to-left, Arabic font | browser test | layout passes; wording not reviewed |
| Offline | saved and sent | honest "not sent yet", exactly once | `once`, queue | scenario F | pass |
| Security | demo code could delete real cases | separate demo space, admin apart, change log | `ns`, `adminOnly` | `tests/security` | 14 pass |
| Environmental numbers | kg without a source | counts, surveys per 100 m, sourced weights | `m.surveyAdd`, `weights` | `tests/integration` | pass; **no new beach data** |
| Reports | none | 8 PDF and CSV reports, 2 languages | jsPDF, own font | browser test | 16 PDFs open |
