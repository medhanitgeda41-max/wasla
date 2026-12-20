# Wasla: voice test (added after the deadline)

**▶️ [Watch the voice test video](https://drive.google.com/file/d/1k7Vu914Pcs2SvlVKsHUT-dazxeN0mjgG/view?usp=drivesdk)**

This video shows a visitor asking the Wasla device a question by voice. They hold the TALK button, speak to the INMP441 microphone and let go. The question goes to the Wasla server, Groq's Whisper turns the speech into text, and the AI's answer appears on the device's screen.

## Why this came after the deadline

We are adding this file on **20 December 2026, after the final deadline** (19 December, 23:59 UAE time). It is not part of our on-time submission. We are being open about the reasons:

- **Voice was still being finished.** In our submission video we said we were "currently working on the voice module". The microphone (INMP441) and the TALK button were wired and tested on the night of the deadline.
- **We found a real bug in the voice code.** Pressing TALK only started recording *after* the button was released. Everything said while holding the button was lost, so nothing was sent for speech-to-text. We fixed it so the device records while TALK is held and sends the recording as soon as it is released.
- **We found a memory problem.** The device kept 40 KB of memory reserved for video at all times. That left too little for the secure connection to the server, so voice and AI requests sometimes failed with "no internet" while the internet was fine. We now reserve that memory only while a video plays.
- **We fixed Wi-Fi and server reliability at the same time.** We made the internet check more patient on phone hotspots, stopped background requests from freezing the screen, and made Groq answer faster (low "thinking" on the gpt-oss models).

The voice test in this video was recorded after these fixes, in the early hours of 20 December.

## What is in the video

- The visitor holds **TALK** and asks about a product.
- The device sends the recording to the Wasla server, which uses Groq Whisper (speech-to-text) and then the AI.
- The device shows **"You said: …"** and a short answer in English. Prices and budgets are calculated from the seller's own data, not guessed.
