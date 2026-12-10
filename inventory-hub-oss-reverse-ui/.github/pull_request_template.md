## What changes and why

<!-- One or two sentences. Link the issue if there is one. -->

## Demo (`/demo`) — required

A change to a feature or to the UI updates the browser demo in the same pull request: the demo data port
(`src/client/demo/demo-port.ts`), its fictional sample data (`seed.ts`), the classification of new operations
(`capabilities.ts`), the demo guide, and — when the main path changes — the README walkthrough (`pnpm gen:demo-flow`).
Tick exactly one box; CI checks this section.

- [ ] The demo is updated in this pull request.
- [ ] Not applicable — reason:

## Checks

- [ ] `pnpm verify` passes, plus `pnpm test:e2e` when UI or API behaviour changed.
- [ ] Code, tests, fixtures and screenshots contain fictional data only.
