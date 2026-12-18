# Wasla – 2. Testing and Project Status

What is finished, what is tested, what still needs the real station, and what is not done.

## 1. Implementation status

Statuses: Not started · In progress · Implemented · Compilation verified · Software tested · Hardware validation pending · Fully verified · Blocked.
For firmware, "Code / Compiled / Hardware tested / End-to-end on hardware" are listed separately.

### Station firmware (v20)
| Feature | Code | Compiled (core 3.3.13) | Hardware tested | End-to-end on hardware |
|---|---|---|---|---|
| Keyboard bounce fix (doubled letters) | Implemented | Yes | Pending (H08, H09) | Pending |
| 45-s visitor session reset (typed text, answers, voice file) | Implemented | Yes | Pending (H22) | Pending |
| No automatic recording on tag; "Press TALK to ask" prompt | Implemented | Yes | Pending (H11) | Pending |
| Voice consent text + temp file always deleted | Implemented | Yes | Pending (H20, H21) | Pending |
| Distinct error messages; 6-s Wi-Fi wait | Implemented | Yes | Pending (H23, H24) | Pending |
| Diagnostics page (no secrets) | Implemented | Yes | Pending (H27) | Pending |
| Package must have producer + products before replacing data; previous shop file kept | Implemented | Yes | Pending (H05) | Pending |
| Station reports firmware version to the website | Implemented | Yes | Pending | Pending |
| Builds on ESP32 core 4.0.0 | — | Not checked here | Pending (H29) | — |
| SPI bus lock for SD + RC522 | Not started (risk only) | — | Pending (H14) | — |
| Arabic/Hindi text on the station screen | Not started | — | — | — |
| Full state machine (STARTUP … RECOVERABLE_ERROR) rewrite | Not started (kept existing screens to avoid risk before the demo) | — | — | — |

### Server (worker.js)
| Feature | Status |
|---|---|
| Deterministic catalogue engine (budget, totals, compare, gift, allergen, contact) | Software tested |
| Intent schema + strict validation of AI output | Software tested |
| Price-claim guard on AI answers | Software tested |
| Producer isolation in AI context | Software tested |
| Photo extraction: no guessed price, provenance labels | Implemented (prompt + response shape); real model not evaluated |
| Model / timeout / token / daily-limit configuration | Software tested (defaults) |
| AI usage metrics (requests, failures, ms, tokens) | Software tested |
| Enquiry type, quantity, source, consent | Software tested |
| Enquiry status set only by the producer; order value only on confirmed | Software tested |
| Question topics, languages, missing information for the dashboard | Software tested |
| Personal data removed from stored questions | Software tested |
| Admin financial dashboard | Not started |
| Festival organiser dashboard | Not started |
| Per-device hotspot password | Not started |
| Firebase security rules review | Blocked (rules file not available) |

### Website (index.html)
| Feature | Status |
|---|---|
| Honest enquiry messages by source (kiosk, NFC, QR, shared link) | Software tested |
| Enquiry type + quantity + preview before sending | Software tested |
| Enquiry status + confirmed orders KPI + CSV export with status | Software tested |
| "What visitors ask about", question languages, missing-information tips | Software tested |
| Producer ROI calculator | Software tested |
| AI extraction provenance shown to the producer | Software tested |
| NFC stickers written with `&src=nfc` | Implemented (old stickers keep working, wording "found through Wasla") |
| Hindi website interface | Not started |
| PDF reports | Not started |

### Real-world validation
| Item | Status |
|---|---|
| Genuine AI evaluation (`tests/ai-evaluation`) | Blocked: needs a Groq key |
| Voice accuracy with recorded speech and crowd noise | Not started (no recordings) |
| Hardware checklist H01–H29 | Hardware validation pending |

## 2. Testing report

Date: 18 December 2026. Run everything again with `tools/run_tests.sh`.

### What was run, and what it proves

| Suite | Kind | Result | What it proves | What it does NOT prove |
|---|---|---|---|---|
| `tests/unit/engine.test.mjs` | Unit, no network | **12 / 12 pass** | Budget filter never returns a product above budget (English, Arabic, Hindi wording); quantity totals; per-kg comparison; gift filter uses producer text only; missing price and allergen messages; AI output validation drops unknown intents/actions and other producers' products; invented prices are detected; station answers ≤ 220 ASCII characters | That the language model classifies real speech correctly |
| `tests/integration/worker.test.mjs` | Real `worker.js`, **fake** Firebase, **fake** Groq | **10 / 10 pass** | Budget question answered with no AI call; an AI answer with an invented price is replaced; producer B's products never reach producer A's prompt; producers cannot change each other's enquiries; login required; enquiries need consent and store type/quantity/source; an enquiry is not recorded as revenue; questions stored without emails/phone numbers; AI down → `ai_busy`, rate limit → 429; voice intent validated and prices computed by code; AI usage counted | Real Groq behaviour, real Firebase rules, deployed Worker |
| `tests/frontend/test_v20.py` | Chromium, **fake** API, WhatsApp intercepted | **21 / 21 pass** | Enquiry type/quantity/source shown; status saved; confirmed orders counted only after the producer marks them; topic analytics and missing-information tips from data; ROI numbers (AED 1,522, 77 orders, 4/month, 153 at AED 10, payback 5 months); NFC enquiry message has no "met at your stall"; preview shows the exact message; nothing sent before pressing send; provenance labels; no price filled when none printed; no JS errors | Real phones, real WhatsApp |
| Earlier website tests (`/home/claude/webtest`, re-run on v20) | Chromium, fake API | pass | Multi-photo AI form, retry spinner, dashboard pages render with no JS errors | — |
| Send-to-station simulation (`/home/claude/wifitest/run.py`) | Website + Python fake station | pass | The website still builds a valid **WPKG1** package (producer, 1 product, 3 files with CRC); the package contains `seller` and a `products` list, so v20's new check accepts it | The real ESP32 parser |
| `tests/firmware/static_checks.py` | Reads the source | **19 / 19 pass** | Pins unchanged; input-only GPIOs never outputs; no automatic recording on tag; voice file deleted; session reset wired to the idle timer; bounce guard present; no 15-s waits; package checked before wiping; diagnostics show no keys | Anything at run time |
| Firmware compile | `arduino-cli`, ESP32 core **3.3.13** | **pass**: 1,595,397 bytes flash (76 %), 112,348 bytes static RAM | It builds on 3.3.13 | That it builds on core 4.0.0 (not available here), or that it runs |

### Not run
- **Hardware**: no test was run on the physical station. All rows in `HARDWARE_TESTING.md` are *Pending hardware validation*.
- **Real AI evaluation**: `tests/ai-evaluation/run_eval.mjs` (22 questions, EN/AR/HI, budget, missing info, isolation, prompt-injection) needs a Groq key. It was **not** run; it refuses to run without a real key so a mocked run can never be reported as a model evaluation. No accuracy percentages exist yet.
- **Recorded speech / noise**: no audio recordings were available. Voice accuracy (word error rate, noise) is unmeasured.
- **Deployed system**: the live Worker, Render site and Firebase rules were not touched.

### Bugs found during testing
- Cross-realm object comparison in the unit test harness (test-only issue, fixed).
- The station needs `seller` and `products` in the package (new v20 rule): confirmed the current website already sends both.

## 3. Hardware test checklist

**Status of every test below: Pending hardware validation.** Nothing in this table has been run on the physical station yet. A successful compile (done) does not prove the hardware works.

How to fill it in: run each test on the real station, write what happened in *Actual result*, set *Pass/Fail*, and add a photo or short video name in *Evidence*. Keep the Serial Monitor open at 115200 baud; v20 prints `ERROR:` lines and `Session reset:` lines that help.

| ID | Test | Preconditions | Expected result | Actual result | Pass/Fail | Evidence | Remaining issue |
|---|---|---|---|---|---|---|---|
| H01 | Cold start | SD card in, data sent before | Product list within ~10 s, Diagnostics shows v20 | | Pending | | |
| H02 | Restart with saved catalogue, no internet | Hotspot off | Products, photos and ready questions work; ask screen says Wi-Fi not connected | | Pending | | |
| H03 | Missing SD card | Card removed | Station starts; Diagnostics shows "SD card: not found"; no crash | | Pending | | |
| H04 | Corrupted package refused | Send a file that is not a Wasla package from the station page | "damaged" message; previous products still shown | | Pending | | |
| H05 | Package without products refused (new in v20) | Hand-made package with empty SHOP | Old data kept; Diagnostics "Last error: Transfer: package had no producer..." | | Pending | | |
| H06 | Normal transfer | Website → Send data to station | "X of X photos"; Diagnostics "Last transfer" filled | | Pending | | |
| H07 | Interrupted transfer | Turn phone Wi-Fi off mid-send | Station says it failed; old products still there | | Pending | | |
| H08 | Typing: doubled letters (v20 fix) | Keyboard screen | Type "market potential" 5 times at normal speed: 0 doubled letters | | Pending | | |
| H09 | Typing: real double letters still work | Keyboard screen | "coffee", "dates" typed at normal speed come out right | | Pending | | If "ee" is lost, lower KEY_SAME_MS |
| H10 | Touch accuracy | Settings > Calibrate touch | Taps hit the right button at all four corners | | Pending | | |
| H11 | NFC tag → product | Tagged product on the reader | Product opens; "Press TALK to ask about this product" shown; **no recording starts** | | Pending | | |
| H12 | Repeated NFC scans | Same tag 20 times | One open per placement (3 s repeat guard) | | Pending | | |
| H13 | Unknown NFC tag | Blank tag | "Empty sticker" message | | Pending | | |
| H14 | NFC + SD at the same time (risk B13) | Tag repeatedly while photos download | No freeze, no corrupt photo | | Pending | | If it fails: add one SPI mutex for SD + RC522 |
| H15 | Microphone detection | INMP441 wired | Diagnostics "Microphone: found" | | Pending | | |
| H16 | Voice: English | Quiet room | "What can I buy for less than 50 dirhams?" → only products ≤ AED 50 | | Pending | | |
| H17 | Voice: Arabic | Quiet room | "شو عندكم بأقل من خمسين درهم؟" → same list | | Pending | | |
| H18 | Voice: Hindi | Quiet room | "पचास दिरहम में क्या मिल सकता है?" → same list | | Pending | | |
| H19 | Voice: noisy place | Real crowd or loud recording | Record result honestly; note what was misheard | | Pending | | |
| H20 | Voice consent text | Press TALK | Screen says voice goes to an online service; a touch cancels | | Pending | | |
| H21 | Voice file deleted | After H16–H20 | No `/wasla_cache/voice.wav` on the card | | Pending | | |
| H22 | Session reset | Type a question, wait 45 s | Back to product list; typed text and answers gone | | Pending | | |
| H23 | Wi-Fi drop and return | Hotspot off 1 min, on again | Reconnects quietly; browsing never blocked | | Pending | | |
| H24 | Server/AI timeout | Block the Worker URL on the hotspot | Clear "server could not be reached" message, browsing still works | | Pending | | |
| H25 | Video playback | Product with video | Plays; other screens still respond after | | Pending | | |
| H26 | Contact producer | Contact screen | QR opens the producer page on a phone | | Pending | | |
| H27 | Diagnostics | Settings (3 s press on logo) > Diagnostics | All rows filled; no password or key visible | | Pending | | |
| H28 | Endurance | 30 min mixed use: 50 product changes, 20 NFC reads, 20 voice questions, 10 network drops, 5 transfers | No restart; Diagnostics "lowest" memory stays above ~40 KB | | Pending | | |
| H29 | Board package 4.0.0 | Team PC with ESP32 core 4.0.0 | Compiles without RAM overflow | | Pending | | Only 3.3.13 was compiled here |

## 4. Progress towards the final submission

The exact Milestone 3 build was not available, so the "before" column is the version delivered on **18 December 2026** (station v19). Where the Milestone 3 state itself is not known, it says *unknown*.

| Feature | Milestone 3 | Before this pass (v19, 18 Dec) | Final (v20) | Technical improvement | Testing evidence | Status |
|---|---|---|---|---|---|---|
| Physical kiosk | Prototype with enclosure, screen, NFC reader (from the proposal doc) | Same, plus optional mic + TALK button | Same hardware, no wiring change | Diagnostics page; safer updates | Compile only | Hardware validation pending |
| Product catalogue | unknown | Sent over the station's Wi-Fi (WPKG1), stored on SD | Package must contain producer + products before old data is replaced; previous shop file kept | Safer replacement | Website → fake station simulation passes | Software tested; hardware pending |
| NFC identification | Tag → seller page (field test: WhatsApp enquiry reached a café) | Tag on kiosk opens product **and starts recording** | Opens product, shows "Press TALK to ask" | Privacy: no automatic recording | Static check | Hardware pending |
| Customer discovery after the festival | NFC → product page | Same | Sticker links carry `src=nfc`; messages say how the product was found | Honest wording | Browser tests | Software tested |
| Voice assistant | unknown | Whisper + LLM answer | LLM returns a strict intent; code computes prices; consent text; file always deleted | Grounded + private | Integration test (fake AI) | Real-model evaluation pending |
| Multilingual | unknown | Voice EN/AR/HI; website EN/AR | Budget/price understanding in EN/AR (+ Hindi numbers) by code | Fewer AI calls | Unit tests (3 languages) | Software tested |
| AI product extraction | unknown | Up to 3 photos; **guessed a typical price** | Price only if printed; provenance per field | No invented prices | Browser test (fake AI) | Real-model evaluation pending |
| AI accuracy | Prompt rules | Prompt rules only | Code answers + output validation + price-claim guard + isolation | Measurable guarantees | 22 automated server tests | Software tested |
| Recommendations | none | AI free text | Budget filter, gift filter, comparisons, totals by code | Correct by construction | Unit tests | Software tested |
| Customer enquiries | WhatsApp/email with a template | "We met at your stall" for every source | Type, quantity, preview, source-true wording, status, confirmed orders | No false claims; real sales tracking | Browser + integration tests | Software tested |
| Producer analytics | unknown | Views, taps, question counts | + question topics, languages, missing-information tips | Actionable, data-backed | Browser + integration tests | Software tested |
| Offline | unknown | Catalogue + ready questions offline | Same + clearer offline messages, 6-s wait (was 15 s) | Faster feedback | Static check | Hardware pending |
| Screen responsiveness | unknown | Doubled letters when typing | Bounce fix | Fix of a seen bug | Static check | Hardware pending (H08) |
| Firmware reliability | unknown | — | Diagnostics, error notes, safer install | Easier on-site debugging | Compile | Hardware pending |
| Security & privacy | Station keys, hashed passwords | Same | Session reset 45 s; no PII in question logs; producer-only enquiry status | Shared-kiosk safety | Integration tests | Software tested |
| Commercial feasibility | Business report figures | Investment proposal doc | ROI calculator in the dashboard (AED 1,522 → 77 orders/year at AED 20) | Producers can test their own numbers | Browser tests | Software tested |
| Al Dhafra relevance | Liwa date festival focus | Same | Same; demo script built around Al Dhafra | — | — | — |

## 5. Known limitations and risks

### Not done in this pass (honest list)
- **Arabic and Hindi on the station screen.** The station font has English letters only, so station answers are in English even when the question was Arabic or Hindi. The website shows Arabic. Options for later: pre-rendered Arabic phrases, server-rendered answer images, or a lightweight Arabic shaping + font library (memory must be measured first).
- **Spoken answers (text-to-speech).** Not implemented. The station answers in text only; no speaker is assumed.
- **Admin financial planning dashboard and festival organiser dashboard.** Not built. The producer ROI calculator is built.
- **PDF reports.** Not built. Enquiries export as CSV.
- **Per-device hotspot password.** The fixed hotspot name/password (`Wasla` / `wasla1234`) is still used. The station's own transfer hotspot already has a per-device password.
- **Full station state-machine rewrite.** The existing screens were kept and made safer; a full rewrite was judged too risky before the demo.
- **Shared SPI bus lock** (SD + RC522): identified as a risk, not changed without hardware to test on.
- **Hindi interface on the website.** Not built; Hindi works for voice questions only.

### How Wasla behaves in edge cases
- Budget and price answers come from stored prices. A product without a price is never "within budget"; the visitor is told to ask the producer.
- Old NFC stickers (written before v20) have no `src=nfc` marker. Enquiries from them are worded "I found … through Wasla" (true for every source), not "met at your stall".
- "Opened WhatsApp" is recorded as "opened, not proof it was sent". Only the producer can mark an enquiry as a confirmed order.
- The question language chart shows the language a question was written or spoken in. It says nothing about who asked.
- Question logs drop emails and phone numbers, but other personal details a visitor types (for example a name) can still be stored with the question. A retention period (for example 90 days) is still to be decided.

### Risks for the final demo
| Risk | Effect | Fallback |
|---|---|---|
| Festival / venue Wi-Fi | No AI or voice answers | Phone hotspot `Wasla`; offline catalogue and ready questions still work |
| A Groq model is retired | AI answers fail (`ai_busy`) | Set `MODEL` / `VISION_MODEL` in the Worker settings to a current model |
| v20 not yet tested on the board | An unexpected behaviour on stage | Keep the v19 `.ino` ready to flash; rehearse with the hardware checklist first |
| ESP32 core 4.0.0 RAM limit | Build error on the team PC | v20 adds 128 bytes; if it overflows, lower `PKG_MAX` or the video buffer |
| Noise at the stall | Voice misheard | The heard text is shown on screen; touch questions always work |

### Privacy notes (not a legal opinion)
Visitor voice is sent to Groq for transcription and deleted from the station straight after. Enquiries hold the name and email/phone the visitor typed, visible only to that producer. Before a real launch, the data flows should be reviewed against the UAE Personal Data Protection Law (Federal Decree-Law No. 45 of 2021) by someone qualified; nothing here claims compliance.
