# Architecture
```mermaid
flowchart LR
  V[Visitor app] --> W
  G[Guard app] --> W
  M[Municipality dashboard] --> W
  S[Shop app] --> W
  I[Bin sensor, future] -.-> W
  W[Cloudflare Worker: logins, rules, points, analysis] --> F[(Firebase Realtime Database)]
  W --> Q[Groq vision AI]
  V --- P[Small model on the phone, works offline]
```
Static web pages without a framework, one Worker, one database that only the Worker can open. This is the Milestone 3 stack; only the shop app is new.

## Who may do what
```mermaid
flowchart TD
  T[Signed token] --> C{Signature, date, type}
  C -->|wrong| X[401]
  C -->|u| V[Visitor: own photos, points, vouchers]
  C -->|g or a| G[Guard: cases, bins, checks]
  C -->|s| S[Shop: own rewards, own vouchers]
  C -->|m| M[Officer: totals, settings]
  C -->|a with admin mark| A[Administrator: add or remove guards]
  T -->|ns = demo| D[Same rights, but only inside /demo]
```
## Sensor connection (prepared, never used with hardware)
```mermaid
flowchart LR
  D[ESP32 + ultrasonic] -.->|device id, key, time, fill| W[iot.reading]
  SIM[Simulator] -->|marked SIMULATED| W
  W --> K{Key, clock, not repeated, 0-100%}
  K -->|bad| R[Refused]
  K -->|good| B[(Bin state and history)]
```
## Milestone 3 and now
Before: the Worker read a value, changed it and wrote it back, so two requests could overwrite each other. Now: changes are conditional. Before: demo and real data were mixed. Now: separate spaces.
