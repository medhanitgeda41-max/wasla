# Implementation status
Updated 18 December 2026. **Nothing here is deployed yet.** "Tested" means automatic tests with a fake database and scripted AI answers, unless it says otherwise.

| Module | State | Tested |
| --- | --- | --- |
| Safety rules, levels 1-5, unknown item, "cup" when material is not certain | Done | yes |
| Report a danger without a photo, report number, status for the visitor | Done | yes |
| Report-only areas | Done | yes |
| Duplicate photos: exact, edited copies, unusual patterns, staff review | Done | yes, and measured on real photos |
| Comparing photos by meaning (embeddings) | Not done | - |
| Points ledger, no double payment | Done | yes |
| Vouchers: limits, budget, expiry, cancel, one use | Done | yes |
| Shop app | Done | yes; camera scanning not tested on a phone |
| Clean-up session and six evidence states | Done | yes |
| Before/after photo of the cleared spot | Partly: optional, supporting evidence only | code yes, accuracy no |
| GPS check, signed bin stickers, manual check | Done | yes, with simulated positions |
| Guard: case steps, history, filters, late marks, join, reopen | Done | yes |
| Municipality: overview, map, trends, cases, bins, impact, costs, settings | Done | yes |
| Repeated places and advice | Done | yes, with example data |
| PDF and CSV reports, 8 types, English and Arabic | Done | yes, files opened and read |
| Arabic in all four apps | Done | layout yes; **wording needs a native reader** |
| Offline: saved and sent once | Done (existing, made safer) | yes |
| Sensor connection | Prepared, **simulated only** | server yes, no hardware |
| Cost calculator | Done, planning numbers | yes |
| AI accuracy | Tool ready, **not evaluated** | needs Groq key and photos |
| Face blurring | Not done | - |
| Push/SMS/email notices to guards | Not done (guard app polls every 20 s and rings) | - |
| Login expiry, password reset | Unchanged; no reset function | - |
