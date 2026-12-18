# Wasla – 3. Demo and Presentation

The final demo, pitches, judge questions, and the plan for a better-looking station.

## 1. Final demo script

Check the hackathon's real time limit and format before recording. Show only what works on the day; label anything recorded earlier or simulated. The demo producer "Nakhlat Liwa Dates" is a **fictional example business**, and its prices are illustrative.

### Three-minute video
| Time | Show | Say (short) | Must be real? |
|---|---|---|---|
| 0:00–0:15 | A busy stall: one person packing, visitors waiting | "At festivals in Al Dhafra, family producers can't answer every visitor. People leave with questions, and after the festival they can't find the producer again." | Can be a re-enactment (label it) |
| 0:15–0:30 | The Wasla kiosk on the counter | "Wasla is a small AI sales assistant: a kiosk, NFC stickers on products, and a website for the family." | Real hardware |
| 0:30–0:50 | Website: Add product → 3 photos → AI fills the form → provenance list → producer fixes the price → Save | "The family adds a product from photos. Wasla says what it read from the label and what the producer must check. Nothing is published until they save." | Real (needs Groq) |
| 0:50–1:05 | Send data to station → station shows "X of X photos" | "One button sends the catalogue to the kiosk over its own Wi-Fi. It works offline afterwards." | Real |
| 1:05–1:30 | Press TALK: "What can I buy for less than 50 dirhams?" then the same in Arabic | "Visitors ask in English, Arabic or Hindi. Prices and budgets are worked out from the producer's real prices, not guessed by the AI." | Real; say if the venue is quiet |
| 1:30–1:45 | Place a tagged product on the reader → product opens → "Press TALK to ask about this product" | "Put a product on the kiosk and it opens. The kiosk only listens when the visitor presses TALK." | Real |
| 1:45–2:05 | Phone taps the NFC sticker on a box at home → product page | "Weeks later, at home, a guest taps the box and finds the family again. No app." | Real phone |
| 2:05–2:20 | Enquiry form: Bulk order, 10 boxes → preview → WhatsApp opens with the message | "The visitor checks the message before sending. It says honestly how they found the product." | Real (send to a team phone) |
| 2:20–2:35 | Dashboard: What visitors ask about, missing information tip, enquiry status → Confirmed | "The family sees what visitors ask about and what is missing from their page. Only orders they confirm count as sales." | Demo account: say the figures are demonstration data |
| 2:35–2:45 | Turn the hotspot off: browsing and ready questions still work; ask screen says Wi-Fi is not connected | "No internet? The catalogue still works." | Real |
| 2:45–3:00 | ROI calculator; closing line | "A kiosk is AED 499 and the plan AED 79 a month — about 4 extra orders a month cover the plan at AED 20 profit per order. Our aim: an affordable sales assistant for every family business in Al Dhafra." | Proposed prices, say "proposed" |

### Pitches
**30 seconds.** Family producers at UAE festivals lose customers twice: at a crowded stall, where nobody has time to answer every question, and after the festival, when people can't find them again. Wasla is a small kiosk with NFC stickers and a website. Visitors ask in English, Arabic or Hindi and get answers only from the producer's own details; a tap on the product reconnects them later. We're asking for a pilot with five families at Al Dhafra.

**60 seconds.** Add: the AI is controlled — prices, budgets and comparisons are calculated from stored prices, and anything not provided is referred to the producer. The kiosk works offline and is portable. The family sees what visitors ask, and only orders they confirm count as sales. Business model: proposed AED 499 kiosk + AED 79/month, or AED 50/day rental for organisers.

**3 minutes.** Follow the video table above.

### Live demo checklist (night before)
- [ ] Flash v20 and run H01, H06, H08, H11, H16, H17, H22 from `HARDWARE_TESTING.md`.
- [ ] Deploy the v20 Worker; send one test question from the website; check `ok: true`.
- [ ] Check Groq models are live; set `MODEL` / `VISION_MODEL` if not.
- [ ] Phone hotspot `Wasla` / `wasla1234` on (2.4 GHz / Maximise Compatibility on iPhone).
- [ ] Send data to station; Diagnostics shows v20, products, "Last transfer".
- [ ] Two NFC stickers: one linked to the kiosk, one written for phones (with the v20 link).
- [ ] Charged power bank, spare USB cable, SD card backup of `/wasla_cache`.
- [ ] Demo account loaded; demo banner visible on the dashboard.

### Backup plan
| If this fails | Do this |
|---|---|
| Wi-Fi at the venue | Phone hotspot; if still nothing, show offline browsing + a recorded voice clip (label it "recorded earlier") |
| Groq / AI | Budget, price and comparison questions are answered by code on the server — but they still need the server. Show the ready questions (fully offline) and the recorded clip |
| Station hardware | Recorded video of the station (label it) + the live website |
| NFC reader | Phone NFC tap on the sticker still works (it doesn't use the kiosk) |

### Likely judge questions and honest answers
- **How do you stop the AI making things up?** Prices, budgets, totals and comparisons are calculated by code from the producer's stored prices. The AI only gets this producer's details, and any AED amount in its answer that isn't in the catalogue is replaced by "not provided, please contact the producer". This is covered by automated tests; a full accuracy evaluation with the real model is still to be run.
- **What if there's no internet?** The catalogue, photos, videos and ready questions are stored on the kiosk's SD card. Voice and free questions need internet; the kiosk says so clearly.
- **Is the voice private?** The kiosk only records after the TALK button, says the voice goes to an online service, and deletes the file straight after. Each visitor's session clears after 45 seconds.
- **Why NFC and not just QR?** Both are supported. NFC works with one tap and can sit under a box; QR is the fallback for phones without NFC. We don't claim NFC proves authenticity.
- **Unit economics?** Proposed AED 499 kiosk against an estimated AED 320 build cost; AED 79/month plan against about AED 29 estimated running cost. These are estimates to be confirmed with supplier quotes and the pilot.
- **Has it been tested at a festival?** Say exactly what was tested (for example the NFC → WhatsApp enquiry test). Don't claim festival results you don't have.

### Photos and recordings to prepare
1. The kiosk on a stall counter (front and 45°).
2. Close-up of tag placement and the "Press TALK" prompt.
3. Screen recording: AI product onboarding with provenance list.
4. Screen recording: send data to station + station "X of X photos".
5. Voice question in English and Arabic (real, quiet room; say so).
6. Phone tapping the NFC sticker on a box.
7. Dashboard with the demo banner visible.
8. Offline test: hotspot off, catalogue still working.

## 2. Station enclosure improvements

No CAD or enclosure source files were in the repository, so these are **proposals only**. No dimensions are given on purpose: measure the real parts first. Nothing here has been built or inspected yet.

| # | Area | Problem seen on the prototype (from earlier photos) | Proposal | Needs |
|---|---|---|---|---|
| 1 | Display edge | The display PCB edge is exposed | A printed bezel that covers the PCB border and leaves the active area and touch surface free | Measure active area vs. board outline |
| 2 | Wiring | Jumper wires visible / loose | Route wires inside; hot glue or a printed clip at each header; short Dupont leads | Inside volume check |
| 3 | Cable management | USB cable pulls on the board | Strain relief: cable tie anchor or a printed clamp next to the USB port | — |
| 4 | NFC scanning spot | Visitors don't know where to place a product | Mark the RC522 antenna area on the top surface with an NFC icon and "Place product here / ضع المنتج هنا" | Find the antenna centre under the shell |
| 5 | NFC distance | Thick shell reduces read range | Keep ≤ a few mm of plastic over the antenna; test read range after printing | Test with the real tags |
| 6 | Microphone | INMP441 inside a closed box hears less | A small grille of holes in front of the mic port; foam behind it against wind/handling noise | Mic position |
| 7 | TALK button | Must be easy to find | Large round button on the front, label "TALK / تحدث" with a mic icon | Button size |
| 8 | Viewing angle | Flat screen is hard to read standing | Tilt the screen back (try 15–25°) on a wedge base | Test with a printed wedge |
| 9 | Stability | Light box can slide or tip when touched | Rubber feet; weight low in the base | — |
| 10 | Lettering | Embossed letters hard to read | Larger, deeper letters or a printed label in contrasting colour | — |
| 11 | Branding | — | Wasla logo (two rings) above or below the screen | — |
| 12 | Bilingual labels | — | English + Arabic for: Place product here, TALK, Power | — |
| 13 | Power cable | — | Exit at the back, not the side facing visitors | — |
| 14 | Ventilation | ESP32 + backlight warm up in a closed box under the sun | Slots at the top and bottom of the back panel; keep the station out of direct sun | Temperature check after 30 min |
| 15 | Servicing | Hard to reach the SD card and board | Screwed back cover (not glued); SD slot reachable without opening the whole case | — |

### Order of work (cheapest and most visible first)
1. NFC spot marking and bilingual labels (4, 12) – stickers, no reprint.
2. Strain relief and wire tidying (2, 3).
3. Bezel + tilted base + mic grille + TALK button hole (1, 6, 7, 8) – one reprint.
