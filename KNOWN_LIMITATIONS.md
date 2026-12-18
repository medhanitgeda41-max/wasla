# Known limits
1. **The photo AI was not measured.** No accuracy number may be used in the pitch.
2. **Not deployed, not tested with real Firebase.** The fake database copies the documented behaviour of ETags; do the live check.
3. The on-phone model was not in the upload. Offline checks were tested only without it.
4. Photos tilted by about 5 degrees are found in only about half the cases. New photos of the same real item from another angle are **not** found as repeats; only the other checks help there.
5. Repeats are searched in the last 800 photos.
6. GPS can be faked. Bin stickers can be photographed.
7. A danger can be missed by the AI. That is why the visitor must confirm with their own eyes and can always report.
8. Word rules for danger work on English AI text. Extra caution also means some harmless items go to a person.
9. Faces are not blurred.
10. No push, SMS or email to guards.
11. Al Dhafra centre points are approximate and not checked on site. All Al Dhafra records are invented.
12. Dashboard numbers use the newest 2,000 clean-ups and 2,000 reports of the chosen and previous period.
13. The map needs internet for its background. Offline, only saved bins are shown.
14. The old shop website was not uploaded. The new shop app uses the same server actions.
15. Emergency numbers (EAD 800 555 and 999) were kept from your app and **not checked again**. Please call or look them up before the final.

## Arabic safety texts for a native reader
In `visitor-app/index.html`: `SAFETY`, `PICKUP`, `confirmBox`, `KINDS`, `showDanger`, `notSentYet`. In `guard-app/guard.html`: `STG`, `FLAG`, `showChecks`.
