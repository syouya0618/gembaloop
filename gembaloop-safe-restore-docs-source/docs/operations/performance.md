# Performance

日本語: [performance.ja.md](performance.ja.md)

This page records what was actually measured, how, and what the numbers do **not** tell you.

## How the application avoids waiting

| Technique | Where |
|---|---|
| One aggregated request per screen (the server builds the whole home screen, board or report in one transaction) | `src/core/ops/insights.ts`, `src/core/ops/improvements.ts` |
| Paging and capped lists (25 rows per page; kanban columns capped at 30 cards with true totals; exports capped at 5,000 rows) | `zPage` in `src/core/ops/kit.ts` |
| Data is fetched only for the screen that is open; optional panels (integration, QR code) load on demand | `useOp(..., { enabled })` in `src/client/app.tsx` |
| In-app navigation never reloads the page; a screen you return to shows its previous data immediately and refreshes in the background | `useRoute`, `useOp` in `src/client/app.tsx` |
| Skeletons while loading; after a save only the affected queries are re-read; "saved" is shown only after the server answered | `QueryView` in `src/client/ui.tsx`, `useAction` |
| No animation on load or navigation (`prefers-reduced-motion` is also honoured) | `src/app/globals.css` |
| No external requests at all (no fonts, analytics or CDNs) | — |
| The demo database (WebAssembly, about 15 MB of assets) is loaded only on `/demo`, never by `/app` | `src/client/root.tsx` |

## Measured values

Measured on 2026-12-07 with `tests/e2e/flows/perf.flow.js` (three page loads, seven samples per operation, medians).

**Environment — read this before comparing:** production build (`next build` + `next start`) on a developer laptop (macOS, Apple silicon), browser and server on the same machine (loopback, so network time is ≈ 0), server in the **embedded in-memory database profile** (`GL_DB=pglite`, synthetic sample data: 8 zones, 5 recurring tasks materialised six weeks ahead plus two weeks of history, about 20 inspections, about 15 improvements). It was **not** measured on PostgreSQL, over Wi-Fi, or on a tablet.

| What | Result |
|---|---|
| First load of `/app` until the home screen shows its data | 73 ms (time to first byte 5 ms, DOMContentLoaded 10 ms) |
| JavaScript transferred for that first load | about 0.86 MB in 16 requests (as reported by the browser's Resource Timing on loopback) |
| In-app navigation: Tasks / Improvements / Floor map / Schedule / Reports / Home | 77 / 83 / 71 / 82 / 101 / 59 ms |
| Returning to a screen already visited (cached data shown first) | 48 ms |
| `home.summary` (whole home screen) | 9 ms |
| `improvements.board` (four kanban columns) | 7 ms |
| `occurrences.list` (14 days of rota) | 8 ms |
| `reports.summary` (30 days) | 26 ms |
| `improvements.create` (a write, including audit entry and history) | 3 ms |
| First ever visit of `/demo` (download the database from loopback, create it in IndexedDB, generate the sample data, show the home screen) | 1.4 s |

The probe fails when the first load exceeds 4 s, an in-app navigation exceeds 2.5 s, or an operation exceeds 1.5 s; these are regression tripwires, not targets.

## What is not covered yet

- **PostgreSQL and real networks.** Expect the per-operation times to be dominated by the network round trip to your server (typically 5–50 ms on a LAN) plus PostgreSQL query time. Re-run the probe against your installation before drawing conclusions.
- **Large data.** The sample is small. The queries use the indexes created in `src/core/schema/001_init.ts`, but behaviour with years of history (tens of thousands of tasks) has not been measured.
- **Low-end tablets.** The first-load JavaScript (about 0.86 MB uncached) will take visibly longer to parse on an old device; later visits use the browser cache and the service worker's static cache.
- **The demo.** The first visit of `/demo` downloads the WebAssembly database (about 15 MB uncompressed) and creates the sample data in the browser; this takes a few seconds and is announced on screen.

## Re-measuring

```sh
pnpm build
pnpm test:e2e            # runs every flow, including the performance probe
```

The measured values are attached to the Playwright report as `perf-steps.txt`.
