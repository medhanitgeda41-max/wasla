# Handover for the next session
**State:** all code is in this repository, tagged `milestone-3` (original) and `main`. 126 server tests, 13 browser tests and a check inside Cloudflare's runtime pass. Not deployed.

**Decisions**
- One Worker file, because it is pasted into the Cloudflare page. Parts are marked with `// =====` headings.
- `txn()` = read with ETag, write with `if-match`. Every change of points, vouchers, clean-ups and cases goes through it.
- `ledger(event)` pays an event once. Event names: `clean_<id>`, `rep1_<id>`, `rep2_<id>`, `buy_<code>`, `back_<code>`.
- Demo logins carry `ns:"demo"`; every path then starts with `/demo`. `demoReset` can only write there.
- Case steps are worked out by `stageOf()` from the old fields, so old cases still work.
- The AI can only raise a danger level, never lower it (`assessSafety`).
- No confidence number for Groq answers: the model gives none that can be trusted.

**Not in the upload, so not checked:** the on-phone model (`model/`, `tf.min.js`), icons, photos, fonts, the guard app's service worker, the old shop website.

**Next steps**
1. Deploy in the order of DEPLOYMENT_GUIDE.md and do its live check.
2. Measure the AI (`tests/ai-evaluation/README.md`), including the cup from Milestone 3.
3. A native Arabic speaker reads the safety texts (list in KNOWN_LIMITATIONS.md).
4. Test on a real iPhone and Android phone, and print one bin sticker.
