# Wasla – an AI sales assistant for family producers at UAE festivals

**🌐 Website: [https://wasla-tgnv.onrender.com](https://wasla-tgnv.onrender.com)**

Open the website, watch the 1-minute kiosk video at the top, then press **Explore Demo** to try the producer dashboard.

## The problem
At busy festivals in Al Dhafra and Liwa, a family stall often has one person explaining products and another packing orders. Visitors ask simple questions: the price, whether there is something under AED 50, whether the dates are good as a gift, whether the family delivers or takes bulk orders. Answering all of them while completing a sale is hard, so visitors who wait too long walk away.

The second loss comes after the festival. A guest tastes a date at home and asks where it came from. The host remembers the stall but not the business name, so the product has no way back to its maker, and a recommendation is lost.

Language makes both harder: visitors speak Arabic, English, Hindi and more, and a printed QR code cannot answer any of their questions.

## Our solution
Wasla gives every product a way back to its maker. It has three parts:

1. **Wasla Kiosk.** A small, portable ESP32 touch-screen station on the stall counter. Visitors browse the products and ask questions by touch or by voice (English, Arabic or Hindi). Prices, budgets and comparisons are worked out from the producer's own data, never guessed. The catalogue also works offline.
2. **Wasla Tags.** NFC stickers on each product. Placing a product on the kiosk opens it; tapping the sticker with a phone opens the producer's page, even weeks later at home. No app is needed.
3. **Wasla Dashboard.** A website where the family adds products from photos with AI help, sends the catalogue to the kiosk, sees what visitors ask about, and manages enquiries. Only orders the family confirms are counted as sales.

## Links
- **Website:** [https://wasla-tgnv.onrender.com](https://wasla-tgnv.onrender.com)
- **Try the demo:** open the website and press **Explore Demo**. The demo producer "Nakhlat Liwa Dates" is a fictional example business, and its prices and figures are for demonstration only.

## What is in this project
| File | What it is |
|---|---|
| `index.html` | The website (upload to GitHub; Render updates the site) |
| `worker.js` | The server (Cloudflare Worker with Firebase and Groq AI) |
| `Wasla_Station_v21.ino` | The kiosk program for the ESP32 (upload with Arduino IDE). v21 = simpler screens: one bottom bar with Ask, Photos/Home and Contact |
| `Wasla_1_Technical_Guide.md` | System, hardware pins, station code changes, AI pipeline, files, build and deploy |
| `Wasla_2_Testing_and_Status.md` | What is done, test results, hardware test checklist, progress since Milestone 3, limitations |
| `Wasla_3_Demo_and_Presentation.md` | 3-minute demo script, pitches, judge questions, enclosure improvements |

## Current status (19 December 2026)
- Software: 22 server tests, 21 website tests and 19 station code checks pass. The station program (v21) compiles.
- **Not yet tested on the real station**, and the real AI has not been evaluated yet. See `Wasla_2_Testing_and_Status.md`.

Built for the Community Track of the Tatweer Hackathon 2026, United Arab Emirates.
