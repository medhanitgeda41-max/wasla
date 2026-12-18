# Testing report
18 December 2026. Nothing was tested on the live system or with the real AI.

## Results
| Test | Kind | Result |
| --- | --- | --- |
| Server rules | 126 automatic tests, fake database, scripted AI | 126 passed |
| Apps in Chrome | 13 tests: scenarios A-H, demo, Arabic, reports | 13 passed |
| Accessibility | axe-core, WCAG 2.2 AA rules, main screens and all 9 dashboard pages in both languages | no violation found; not a full audit |
| Cloudflare's own runtime (workerd) | 4 checks | 4 passed |
| PDF files | 16 files (8 types, 2 languages) | open, fonts embedded, text readable |
| **Real photo AI** | needs key and photos | **not evaluated** |
| **Beach** | Milestone 3: two clean-ups at Al Mamzar | nothing new |

## Targets in the brief
| Target | Done |
| --- | --- |
| 50 waste photos, 15 dangerous photos | **0**, not evaluated. Tool: `tests/ai-evaluation/` |
| 20 duplicate cases | 17 automatic, plus the measurement below |
| 10 wrong and 10 right places | 10 and 10 (simulated positions) |
| 5 reward journeys | 15 tests |
| 5 visitor, 5 guard, 5 shop journeys | covered by the browser and server tests above |
| Offline | lost connection in the middle, repeated sending, server error |

## Repeated photos, measured on real pictures
TrashNet (MIT licence): litter on a white board, **not beach photos**. Settings were chosen on one set; the numbers are from a **second set** nobody tuned on: 150 photos with 13 edits each, and 800 other photos.

| Edit | Found | | Edit | Found |
| --- | --- | --- | --- | --- |
| Smaller, compressed, darker, more contrast | 150/150 each | | Cropped 80% / 90% / 95% | 150 / 149 / 149 |
| Brighter | 149/150 | | Corner crop, mirrored, turned 90 or 180 | 150/150 each |
| **Tilted 5 degrees** | **81/150** | | **All together** | **96.3%** |

Wrongly called a copy: 2 of 800 different photos (0.25%), 3 of 120,000 pairs. Such a photo is never refused, it waits for a person. Beach photos may give other numbers.
Repeat: `tests/duplicate-detection/make-set.py`, then `measure.mjs`.

## Milestone 3 against now
Same script, `tests/baseline-m3.mjs`:

| Attack or failure | Milestone 3 | Now |
| --- | --- | --- |
| 50 points, 3 requests at once | 3 vouchers | 1 |
| One clean-up, 3 requests at once | paid 2x | 1x (also with 10) |
| Same photo, changed fingerprint | new clean-up | suspected repeat, points wait |
| Public demo code deletes a real report | yes | no |
| Guard code adds guards | yes | no |
| "Broken glass" in the text, "safe" in the form | pick up | guard |
| AI down, unknown item | cannot report | reported to a person |
| AI hangs | no limit | stops (15 s), safe answer |

## Speed of the server code (test computer, no internet time)
| Step | Median | 95% |
| --- | --- | --- |
| Read a photo and make a fingerprint | 0.5 ms | 0.8 ms |
| Compare with 800 photos | 0.9 ms | 1.1 ms |
| Whole photo request without AI time | 11.6 ms | 12.7 ms |
| Dashboard over 1,500 clean-ups | 16.1 ms | 23.1 ms (median was 87.9 ms before improving) |

The fake database is part of these times. There was no "before" measurement of the live app. Slow mobile internet was not measured.

## Found and fixed while testing
Hotspot analysis too slow; low contrast on two labels; map layer box too large; a code typed by the shop could disappear while the page refreshed; a crash when a guard changed page quickly.
