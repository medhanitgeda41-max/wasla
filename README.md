# Wasla · وصلة
**AI-enhanced product discovery with kiosk and NFC tag implementation.**
One of the  fundamental  problems at big  festivals for small local sellers as well as  other local retailers is to manage answering  question raised by  all the investors and buyers  about products at the same time and minimize response time to  questions. Investors have little to no patience when it comes to discovering products in detail, especially in huge festivals.  Another problem is products  travel  to customers that are further away and that customer  doesn't knows which local producer made that product and how to contact them even if they like it . Qr code are used in  somecases to solve the second problem, but they are not programmable and need continous detachment and reattachment to the product for updates. Also not all product are suitable for qr code attachments.   

## 🔗 Live links
| What | Link | Who uses it |
|---|---|---|
| 🌐 **Wasla website** | **https://wasla-tgnv.onrender.com** | Sellers (sign up, profile, products, NFC tags, station) and visitors (product pages, Ask AI, contact the seller) |
| 🛠️ **Wasla station controller** | **https://wasla-tgnv.onrender.com/admin** | Wasla team only: make station IDs and QR labels, mark stations sold, block lost stations, fraud alerts (needs the admin code) |

The station code uses the same website (`SITE_URL = "wasla-tgnv.onrender.com"`) and the Wasla server on Cloudflare (`liwaloop-ai…workers.dev`).

# Wasla v7:  Wasla answers questions raised at festivals and connect with buyers and investors  on your behalf of you  and also   advertise you and your products  from further abroad

A seller buys a Wasla station once (like any device) and uses it at any festival or market. Sellers  create profile and add thier product on wasla website .They  then  connect their wasla profile  to the    Wasla station. The wasla station  enables them to display thier product and receive answers  to questions about the product even when they are not around on any festival in aldhafra or in  UAE. The station is portable and USB plug-powered.  It has a AI enabled smart  product discovery features where buyers or investors can bring nfc tagged product near the wasla station and discover about the product and at the same time, connect with a single "send Hi" button to the seller through  connect with the seller button displayed at the station.  NFC tagged product can also travel further away carrying the seller information to further customers. Using NFC tag to attach to the product means it is programmable and users can adjust  links associated with  product and still  don't need to change the tag unlike the QR code.

## How it works
1. **Seller setup (at home, once):** turn the station on, join its Wi-Fi setup page from a phone and pick the Wi-Fi. The screen shows a QR code, the website link and a 6-digit code. Scan the QR (it fills in the code), sign up or log in: the station is connected.
2. **At the festival:** turn it on and pick the festival Wi-Fi (or a phone hotspot). The screen shows the shop and a **QR code**: "Scan to save".
3. **Investors** scan the QR (or tap their phone on the optional NFC sticker). The stall opens on the website with **Save this stall**. They create an account once (email + password, then name, company, phone) and find every saved stall later on the website → Investor.
4. **The seller sees "Your buyers"** ranked (came back, wrote, recent) + **Rank with AI** (Groq): fit score, why, what to offer. They message investors directly.
5. **Investors** run the AI market-matching agent (reads seller photos, details and links, stops for their OK at each step) and message sellers.

## Hardware (v7)
ESP32 DevKit V1 · 3.5" ILI9488 SPI screen · DS1307 clock · HC-SR04 ultrasonic (wake-up + people counter) · WS2812B LED strip (6-8 LEDs) · optional NFC sticker NTAG213/215 (≤ 30 mm, no wires).
Wiring: `station/Wasla_v7_wiring.png`. Code: `station/Wasla_station_v7_qr.ino` (same file for every station; the QR generator is built into the ESP32 board package).

## 3D print (v7, `3d/`)
BASE_BLACK + BASE_WHITE (front letters), LID_BLACK + LID_WHITE (tap circle, text, light bar), SCREEN_LEDGE_BLACK. About 96 g PLA.
Screws: 4× M3×10 (lid), 4× M2.5×6 (ESP32), 4× M2×6 (sensor), 2× M2.5×8 (ledge). The NFC sticker is glued in the round pocket under the lid.

## Server
`liwaloop-worker.js` on Cloudflare (secrets: FIREBASE_SA, SESSION_SECRET, GROQ_API_KEY — never in GitHub).


## New: seller pages, say hi, Pro AI (December 12)

**Seller (after buying the station):** scan the QR on the station screen → create an account → connect the station.
Then fill your page: main photo, product photos and a photo gallery (📷 Upload: photos are shrunk on the phone and kept by Wasla),
your story / history, and video links (YouTube shows inside the page; Instagram/TikTok open as links).

**Investor:** scans the QR on the stall screen → sees the seller's photos, story, videos and products →
first time: creates an account (name, company, email, phone) → presses **👋 Send hi** (this also saves the stall).
Later: Investor → Stalls you tapped → **Open page + AI analysis**, and messages in the inbox.

**Seller messaging investors:** "Your buyers" shows each investor; press **💬 Message this investor**.
New messages show a banner at the top of the seller page.

**Pro (subscription) – both use Groq:**
- Investor Pro: AI market analysis of a seller (market now, demand, opportunities, buyers, channels, pricing, competition, risks, recommended deal, sources). Uses `groq/compound` (live web search) and falls back to normal Groq models.
- Seller Pro: "Want to use AI to get more investors' attention at the festival?" → AI festival coach (opportunities now, 30-second pitch, investor pitch, openers, stall tips, festival offer, post for today, follow-up message, ask a question).
- Price placeholder on the site: `AED __ / month` (search for `AED __` in index.html to set it).
- A subscribe button saves a request in Firebase under `subRequests/`. You take payment, then turn Pro on:
  - investor: `cards/<code>/plan = "pro"`, `cards/<code>/planUntil = "2027-12-31"`
  - seller: `sellers/<id>/plan = "pro"`, `sellers/<id>/planUntil = "2027-12-31"`
- **Demo is free:** the investor demo, the new **🎁 Try the seller demo** button, and any seller whose email contains "demo".
- For judging you can make Pro free for everyone: in Cloudflare add the variable `FREE_AI` = `1` (remove it after).

Works at any festival or market in the UAE: nothing in the system is tied to one festival.
Secrets stay in Cloudflare only (GROQ_API_KEY, FIREBASE_SA). Nothing secret is in this repo.


## Seller-only version + live codes (station v8)

Wasla is now **for sellers only**. Investors have **no account**.

**At the stall:** the station screen shows a QR code that **changes every 10 seconds**. Each code is signed by the station's own secret key (HMAC-SHA256),
so the server knows the person was really standing at the stall. A photo of the code or a forwarded link stops working after about 2 minutes.

**Investor:** scans → sees the seller's page → fills a 1-minute form (name, company, role, phone or email, what they want, note) → "Thank you".
Their details go to that seller only.

**Seller (website):** "Your investors and buyers" lists every contact with a badge:
✅ Met at your stall (live code) · 🔗 From your link (printed sign / NFC sticker) · 📇 Business card · ✍️ Added by you.
Buttons: Call, WhatsApp, Email, delete, and download all contacts as CSV.
Wasla Pro (free for demo sellers, or for everyone with `FREE_AI=1`): 🤖 "Who will buy?" ranks contacts with Groq AI,
✍️ AI writes a follow-up message (it opens WhatsApp/email already filled in), 📇 scan a business card with the camera, and the AI festival coach.

**Station v8 (`station/Wasla_station_v8_codes.ino`)** — same wiring as v7, no new parts:
- live signed QR every 10 s, with the code under it ("LIVE CODE 4F7-A2C") and a small bar showing the next code coming;
- works offline after it has been online once (key saved in flash, time from the battery clock);
- attention mode: someone stops in front of the stall → the QR page jumps up with a gold blink and stays while they look;
- new contact → green flash and "New contact!" on the screen within about 20 seconds;
- "5 investors met today" under the QR;
- people counter (passers-by, stops, time spent) as before.
Upload it in the Arduino IDE like v7. It needs the station to be online once after the update to get its live-code key.


## Current version: accounts, "Say hi", NFC product tags, product AI chat

**Seller (after buying the station):** the QR on the box opens this website → create an account (company name, email, password)
→ connect the station with the 6-digit code on its screen. The seller site has a menu:
- **👤 Profile:** company name, photo, story, videos, links, station.
- **📦 Products:** each product or service with a short description (price is optional for services).
  For each product: **📲 Write NFC tag** (Android Chrome writes the tag directly; on iPhone the site shows how to do it with the free NFC Tools app),
  **🔗 Copy link** and **👁️ Preview**. Stick the small NFC tag under the product.
- **🤝 Investors:** investors who scanned your station and said hi, the products they looked at, their email, and a chat to reply.
  Also "Other contacts" (business cards, people added by hand) and the AI tools (Pro).

**Investor at the stall:** scans the QR on the station screen → creates a free account (email, username, password; 20 seconds) → presses **👋 Send hi**.
After that they can tap any product's NFC tag with their phone: the product page opens with its details and **🤖 Ask about this product**,
a Groq chatbot that uses the seller's details plus expert knowledge about that kind of product (it never invents prices or stock).

**Investor at home:** opens the website and signs in → the dashboard shows every seller they met, each seller's page link (`?seller=…`) and the messages.
After saying hi they can also press **📧 Email me this seller's link**, which opens their own email app with the link ready to send to themselves.

Links: `?s=ST..&t=..&k=..` = station QR (changes every 10 s) · `?seller=<id>` = seller page · `?ps=<seller>&pk=<product>` = product (written on the NFC tag).


## Station v9: touch catalog (`station/Wasla_station_v9_touch.ino`)
- The screen shows everything the seller sells. Investors touch a product with the pen (or a finger) to see photo, price
  and description. More than 6 products: PREV / NEXT pages.
- **ASK THE AI ABOUT IT** (on the station screen, no phone needed): touch a ready question (How made? / Why special? /
  How to store?) or **TYPE A QUESTION** on the pen keyboard. The Groq answer appears on the screen (MORE for long answers).
  See `station/Wasla_station_screens.png`.
- **CONNECT WITH SELLER** is always at the top. Touch it → the live QR (changes every 10 s) → scan → account → say hi.
- When an investor taps a product's NFC tag with their phone, the station shows that product too ("Someone tapped this product!").
- Someone stops in front of the stall → the CONNECT button glows.
- Touch wiring (5 wires, the pins the RFID reader used): T_CLK → D14, T_DIN → D13, T_DO → D34, T_CS → D27, T_IRQ → D26.
  Library: **XPT2046_Touchscreen** (Paul Stoffregen). If touches land in the wrong place: open Serial Monitor, touch the corners,
  and set TS_MINX/TS_MAXX/TS_MINY/TS_MAXY (and TS_FLIP_X / TS_FLIP_Y / TS_SWAP_XY) at the top of the file.


## Station ID (print it on the back)
Every station has a fixed ID like **ST482913**, made from its chip. At start the Serial Monitor (115200) prints:
`STATION ID (print on the back): ST482913   QR link: https://wasla-tgnv.onrender.com/?pair=482913`.
Print the ID and a QR of that link on a sticker on the back. The seller scans it (or opens the website), signs up,
fills in the profile, and at the bottom **Connect your station** the ID is already filled in: press **Connect my station**.
The station must be ON and on Wi-Fi (its screen shows the same ID). Nobody else can take a connected station.

## Station v11: touch, NFC product stickers, ask the AI anything (`station/Wasla_station_v11.ino`)
- **Set up a sample (once):** website → Products → **📲 Write NFC tag** (Android Chrome writes it directly; on iPhone the page
  copies the link and opens **NFC Tools** → Write → Add a record → URL → paste → hold the sticker). That's all:
  the station reads that link, so the same sticker works **on the station and on any phone**. (Stickers: NTAG213/215/216.)
- **Tap a product on the station** → the screen opens it → **ASK THE AI ABOUT IT**.
- **ASK THE AI** (top of the main screen) → ask **anything** with no product needed: market chances, this shop, business, the UAE, general questions.
  Ready buttons: **Market chance?**, About shop?, Best pick? On a product: How made?, Why special?, **Market chance?** Or type with the pen.
- Old way still works for blank stickers: **🏷️ Link by tapping** → tap the sticker on the station within 2 minutes.
- **CONNECT WITH SELLER** shows the seller's **WhatsApp** and **email** (from the profile; "Contact email" or the account email) and the live QR.
- **Touch** is read directly (no library) and calibrated on screen the first time (touch 3 crosses). Calibrate again: keep a finger on the screen while it starts.
- **Wiring:** touch T_CLK D14, T_DIN D13, T_DO D34, T_CS D27, T_IRQ D26 ·
  **RC522** SCK D19, MOSI D22, MISO D39 (VN), SDA/SS D15, RST → 3V3, 3.3V, GND. Library: **MFRC522** (GithubCommunity).

## Investor → seller: Email and WhatsApp with a ready message
**Investors have no account.** After scanning the station QR they type full name, company and email once, then press
**📧 Send hi by email (Gmail)** or **💬 Send a message on WhatsApp**: Gmail / WhatsApp opens with a ready message, they press send.
The seller also sees them on the website (Contacts, ✅ = was really at the stall) and the station shows "New contact!".
After saying hi (and on the seller page, product page and dashboard) the investor sees the seller's WhatsApp and email and two buttons:
**📧 Send an email** and **💬 WhatsApp**. They open the investor's own email app / WhatsApp with a message already written:
"Wasla: Omar (Heritage Fund) wants to connect with Liwa Honey Co" + date, product, name, company, email, phone, "Sent with Wasla (station ST101)",
so the seller knows exactly who wrote. No email server or setup is needed. (The automatic reminder emails were removed.)
