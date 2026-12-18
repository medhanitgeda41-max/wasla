# Wasla

An AI sales assistant for family producers at UAE festivals: a countertop ESP32 kiosk, NFC product stickers, and a website for the producer. Built for the Community Track of the Tatweer Hackathon 2026.

- **Station** (`firmware/`): ESP32 + 3.5" ILI9488 touch screen + RC522 NFC reader + SD card, optional INMP441 microphone with a TALK button. Version v20.
- **Website** (`web/index.html`): producer sign-up, products (AI fill from photos), dashboard, public product pages, send data to the station.
- **Server** (`worker/worker.js`): Cloudflare Worker with Firebase and Groq (speech-to-text and language models).

Start here: `docs/IMPLEMENTATION_STATUS.md` (what works and what is verified), `docs/TESTING_REPORT.md`, `docs/FINAL_DEMO_SCRIPT.md`.

## Build and test
```bash
tools/run_tests.sh                 # server, website and firmware checks; nothing real is contacted
tools/build_firmware.sh v20        # assembles and compiles the station sketch (no upload)
```
Upload the sketch from `build/Wasla_Station_v20/` with the Arduino IDE (board: ESP32 Dev Module, partition: No OTA). Deploy `worker/worker.js` in the Cloudflare dashboard; push `web/index.html` to the GitHub repository that Render serves.

## Configuration
Worker variables are listed at the top of `worker/worker.js` and in `docs/AI_PIPELINE.md`. Never put keys in this repository.
