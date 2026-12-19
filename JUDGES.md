# Wasla: for the judges

**Wasla** is an AI sales assistant for family producers at UAE festivals. It has three parts:

- **The Wasla device:** a touch-screen kiosk on the stall counter.
- **Wasla Tags:** NFC stickers on every product.
- **The Wasla Dashboard:** a website for the producer.

**Try it now:** https://wasla-tgnv.onrender.com, then press **Explore Demo**.

Full details are in [Wasla_System_Documentation.md](Wasla_System_Documentation.md).

---

## 1. Hardware: the system working

### ▶️ Video: the real Wasla system working

<!-- PASTE THE VIDEO LINK ON THE NEXT LINE (replace the whole line). Get the link by dragging the video into a GitHub Issue comment box, or use an unlisted YouTube link. -->
**VIDEO LINK GOES HERE**

What the video shows: the Wasla device on a stall, a product placed on the NFC reader, a visitor asking a question, and a phone tapping the NFC sticker.

![The Wasla device, exploded 3D view with every part labelled](wasla_device_3d.png)

The device is built from these parts:

- ESP32 board
- 3.5" ILI9488 touch screen
- RC522 NFC reader
- SD card
- Optional INMP441 microphone and TALK button
- Powered from 5 V USB

**Circuit diagram** (every wire, taken from the wiring notes in the device code):

![Wasla device circuit diagram](wasla_circuit_diagram.png)

The parts, pins and wiring are in section 4 of the system documentation.

---

## 2. How it works: data flow and structure

![How the Wasla system fits together](wasla_system_flow.png)

| Step | Data | Path |
|---|---|---|
| 1 | Producer adds products (AI drafts them from photos) | Website → `/api` → Worker → Firebase (vision model through Groq) |
| 2 | Catalogue, photos and videos sent to the device | Website → **WPKG1** package over the device's own Wi-Fi (192.168.4.1) → SD card |
| 3 | Visitor places a tagged product on the reader | NFC tag → device opens the product from the SD card (no internet) |
| 4 | Visitor asks by touch or voice | Device → `/station` or `/station/voice` (station key) → Worker → catalogue engine or Groq |
| 5 | Visitor taps the sticker at home, weeks later | Phone → public product page → `/api` (`prod.info`, `prod.ask`, `prod.contact`) |
| 6 | Producer sees questions and enquiries | Dashboard → `/api` → Firebase |

**How the data is structured (Firebase):**

- producers → products (price, size, details, photos, video)
- stations (key stored as a hash only)
- NFC tags
- questions (emails and phone numbers removed)
- enquiries (type, quantity, source, status)
- daily AI usage

---

## 3. Technical notes: how the code works and how to run it

| File | What it is | How to run |
|---|---|---|
| `Wasla_Station_ ESP_32_Code.ino` | Device program (Arduino, ESP32) | Arduino IDE → ESP32 Dev Module → partition **No OTA** → Upload |
| `Cloud_Fare_Worker.js` (worker.js) | Server (Cloudflare Worker + Firebase + Groq) | Paste into a Cloudflare Worker and add the secrets by name (section 7 of the system documentation) |
| `index.html` | Website: dashboard and public product pages, English and Arabic | Already live at the link above. Any static host works |

Inside each file:

- **The device** keeps its catalogue on the SD card. Pictures arrive already sized for the screen, so they show instantly. Background tasks handle touch, NFC and photos.
- **The server** checks every request (producer login token, station key, or admin code). It answers price, budget and comparison questions with plain code. It calls the AI only when it has to, then checks what the AI said.
- **The website** builds the WPKG1 package in the browser and sends it straight to the device.

Software tests:

- 12 unit tests, 10 integration tests (with fake Firebase and fake AI), 21 website tests and 19 device code checks all pass.
- The device program compiles on ESP32 core 3.3.13.

---

## 4. Novelty: what is new and where to see it

1. **Prices are calculated by code, not by the AI.**
   - Budget ("under 50 dirhams", also in Arabic and Hindi), totals, comparisons and gift questions are answered from the producer's stored data.
   - Every AI reply is checked: unknown intents are dropped, and any price that is not in the catalogue is caught and replaced.
   - See: the catalogue engine between the `<ENGINE>` markers in `worker.js` (`classify`, `resolve`, `validateAi`, `priceClaimsOk`).
2. **The kiosk works offline, with no cable.** The phone sends the whole shop to the device over the device's own Wi-Fi as one checked package (WPKG1, a CRC check on every file). The device keeps working with no internet.
   - See: `sendToStation()` in `index.html`; the package install code in the `.ino`.
3. **One NFC sticker does two jobs.** At the stall, the sticker opens the product on the kiosk. At home, the same sticker opens the producer's page on any phone, with AI chat and contact. No app is needed.
4. **Products from photos, without guessing.** The AI drafts a product from up to 3 photos. A price is only filled in if it is printed on the label. Every field is marked as coming from the label, the AI, an estimate, or missing.
   - See: `s.productFromPhoto` in `worker.js`.
5. **Honest analytics.** An enquiry only counts as a sale when the producer confirms it. Messages say truthfully how the visitor found the product (kiosk, NFC, QR or link).

---

## 5. What is real and what is sample data

| Part | Live or sample |
|---|---|
| Website (Render) | **Live** |
| Server (Cloudflare Worker), database (Firebase), AI (Groq) | **Live** |
| Wasla device | **Real hardware.** See the video in section 1 |
| Demo producer "Nakhlat Liwa Dates" (Explore Demo) | **Sample data.** A fictional business; its prices, photos and figures are for demonstration only |
| Kiosk animation on the home page | An illustration (SVG and CSS), not a recording |
| ROI calculator | Uses the numbers the producer types in; the defaults are examples |
| Automated tests | Use a **simulated** Firebase and a **simulated** AI, so no real data is touched |
| Real AI accuracy | **Not measured yet.** The 22-question evaluation needs our key and has not been run |
| Formal hardware checklist (H01–H29) | In progress; see section 12 of the system documentation |
