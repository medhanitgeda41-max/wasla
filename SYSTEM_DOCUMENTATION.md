# System documentation
| State | What |
| --- | --- |
| **Implemented and tested** (automatic tests) | visitor journey, danger reports, safety rules, duplicates, points, vouchers, shop app, guard cases, dashboard, reports, offline sending, permissions |
| **Implemented, not tested in real life** | signed bin stickers, QR scanning, cleared-spot photo, real Firebase transactions, Arabic wording |
| **Simulated** | bin sensors, all Al Dhafra records, demo shops |
| **Future** | see FUTURE_ROADMAP.md |

Real field evidence so far: two clean-ups (a bottle and a cup) at Al Mamzar Beach in Milestone 3.

## Clean-up
```mermaid
sequenceDiagram
  participant V as Visitor
  participant W as Server
  participant G as Guard
  V->>W: Photo of the litter
  W-->>V: Type, danger level, advice
  V->>W: "I can see it is only ordinary litter"
  W-->>V: Clean-up number, bins, 30 minutes
  V->>W: Photo at the bin, position
  W->>W: Distance, time, same litter, not a repeat
  alt all rules pass
    W-->>V: Points
  else something is missing or unusual
    W-->>V: Points wait
    G->>W: Approve or refuse
  end
```
States: reported, evidence submitted, checked automatically, checked by staff, waiting, refused. A photo can show that litter is gone or is at a bin. It cannot prove everything, and the apps say so.

## Danger report
```mermaid
stateDiagram-v2
  [*] --> Reported
  Reported --> Assigned: nearest guard on duty
  Reported --> Acknowledged
  Assigned --> Acknowledged
  Acknowledged --> InProgress
  InProgress --> Resolved
  Resolved --> Closed
  Resolved --> Reported: opened again
  Closed --> Reported: opened again
  Reported --> Merged: same as another
```
## Against cheating
```mermaid
flowchart TD
  A[Photo] --> B{Exactly the same file?}
  B -->|yes| R[Suspected repeat]
  B -->|no| C{Edited copy? hash, then picture match}
  C -->|yes| R
  C -->|no| D{Unusual: 5th in ten minutes, impossible travel, no GPS}
  D -->|yes| H[A person checks, points wait]
  D -->|no| P[Points, once]
  R --> H
```
Nobody is banned automatically, and the visitor is never told whose photo was similar. Dangers are always passed on, even if the photo looks like a repeat.

## Voucher
```mermaid
sequenceDiagram
  participant V as Visitor
  participant W as Server
  participant S as Shop
  V->>W: Get this reward
  W->>W: Places and budget left? Points enough? Take points once
  W-->>V: Code and QR, 30 days
  S->>W: Check code
  W-->>S: Valid, used, expired or another shop
  S->>W: Use it
  W-->>S: Done. The next try fails
```
