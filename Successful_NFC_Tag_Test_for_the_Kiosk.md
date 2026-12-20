# Wasla: successful NFC tag test for the kiosk (added after the deadline)

**▶️ [Watch the successful NFC tag test for the kiosk](https://drive.google.com/file/d/1_Z8ItNrQt7OnmwVdCOYc5vaxtQQgLB2j/view?usp=drivesdk)**

In this video, a simulated Wallet  with NFC sticker  that is tagged with link associated with a one of the product  kioks has , is placed on the NFC reader (RC522) under the gold pad of the Wasla device. The device recognises the sticker and opens that product's page on its screen.

## Why this came after the deadline

We are adding this file on **20 December 2026, after the final deadline** (19 December, 23:59 UAE time). It is not part of our on-time submission. We are being open about the reasons:

- **The NFC setup was still being finished.** In our submission video we said we were "currently working on the NFC setup", and that NFC product identification had passed about 50% of our tests.
- **The screen and the NFC reader froze on weak Wi-Fi.** Background requests ran in the same loop as the touch screen and the NFC reader, so a sticker placed during a freeze was missed. Background requests now give up quickly and pause while the internet is down.
- **Some tag look-ups failed because of a memory problem.** The device kept 40 KB of memory reserved for video at all times, which left too little for the secure connection to the server. We now reserve that memory only while a video plays.
- **Stickers now open faster.** A sticker with a product link opens instantly from the device's memory, and a sticker the device has seen before is remembered, even offline.

This video was recorded after these fixes, in the early hours of 20 December.
