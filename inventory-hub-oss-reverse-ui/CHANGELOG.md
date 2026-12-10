# Changelog

All notable changes are documented here. Format: [Keep a Changelog](https://keepachangelog.com/), versioning: SemVer.

## [Unreleased]

### Added

- Demo guide on the demo dashboard: scan and count → review duplicates → close, finalise and export CSV, with step
  states from the dashboard statistics, **Start over**, and the list of features that need a server.
- `src/client/demo/capabilities.ts`: every `DataPort` operation is classified as demo or server-only (type-checked;
  unit test that the demo refuses exactly the server-only ones).
- README (ja/en): animated walkthrough SVG (CSS only, no script or external reference) with a still version for reduced
  motion and a text version; "Try the demo yourself" at the top; theme-aware screenshot. `pnpm gen:demo-flow` redraws it.
- Pull request template with a required Demo section, checked by the new CI workflow "Pull request checks".
- E2E: the demo main path end to end (photo scan, quantities, duplicate review, close, final CSV, start over) with no
  request to `/api` or another host; every `localhost` link in both READMEs opens a working page.
- `pnpm check:docs` also checks HTML images in Markdown (`<img src>`, `<source srcset>`) and that SVG images under
  `docs/` are self-contained, labelled and small.
- Static build of the browser demo for GitHub Pages (`static-demo/`, `pnpm build:pages`, `pnpm test:pages`): the same
  screens and demo data port as `/demo`, every screen reachable under the repository path, no server or network. The
  CI job "Static demo for GitHub Pages" builds and tests it on every push and pull request; `deploy-pages` publishes it
  from `main` only, after every job passed, with Pages permissions only. Published on GitHub Pages since 2026-12-04 and
  linked at the top of both READMEs.

### Changed

- README (ja/en) reorganised for a first look: one-line description, the live demo link and the language switch at the
  top, real screenshots of the published demo in the dark theme with fictional data (dashboard, with a phone version
  on narrow screens; scan and quantity, duplicate review and final export on a phone) with alt text in each language,
  and a table of what the demo and a real installation can do. The animated walkthrough moved into a collapsible
  section; installation, costs, deployment, backups and the MIT licence are unchanged. The tagline line and the
  theme-aware dashboard screenshots left the README (the images stay in `docs/images/`). Retake steps:
  docs/images/readme.
- Status texts (README, docs/verification, deployment guides, ADR 0011, security notes) follow the first CI run:
  PostgreSQL 17 server tests, the Compose start-up and the Chromium E2E pass in CI; Safari on devices, the full
  `pnpm smoke:compose` and any hosted deployment are still not verified.
- `.build/` (local tool output) is ignored by git, Docker, Biome and the repository checks.
- Dashboard screenshots (README images and `docs/verification/screenshots/dashboard-*`) retaken with the demo guide.
- `AppRoot` accepts a base path; the demo resets, the settings demo link and the barcode reader's WebAssembly path follow
  it. Unchanged in the Next.js app (`/demo`, `/vendor/zxing/`).
- `vite` 8.4.1, already installed for Vitest, is now a direct development dependency (builds the static demo).

## [0.1.0] — 2026-12-03 (first public commit; no release or tag yet)

### Added

- Count sessions with state machine (active ⇄ closed → exported), soft delete with retention, restore and purge.
- Count entry with item suggestions, free entry, quantity stepper, continuous entry; strict "not counted" vs 0.
- Optimistic concurrency with conflict dialog, idempotent creates, near-real-time updates by revision polling.
- Barcode reading (native BarcodeDetector or self-hosted zxing-wasm), photo and manual fallbacks.
- Duplicate review by normalised SKU with review invalidation on change.
- Master data (items, categories, locations, units), CSV import with preview/mapping/fingerprinted commit.
- Final/draft exports from immutable snapshots: CSV (BOM option, formula-injection safe) and versioned JSON.
- Roles admin/worker/viewer; setup code for first admin; invitations; password reset links; sign-in lockout.
- PostgreSQL schema with RLS on every table, guard triggers, append-only hash-chained audit log.
- Drivers: PostgreSQL (`pg`) and embedded PGlite; migrations; backup/restore with integrity checks; operator CLI.
- Browser-only demo mode; Japanese/English; dark/light/system theme; PWA; WCAG AA contrast checks.
- Docker Compose (PostgreSQL 17 + restricted runtime role), CI workflow, documentation for users, operators and AI assistants.

### Changed after the first independent review (2026-12-03)

- Migration `0002_hardening.sql`: `pg_temp` last in every function search path; no function executable by PUBLIC;
  last-admin check serialised; invitations/reset links of a disabled or demoted admin revoked; line and review writes
  lock the session row so they cannot race close or the final export.
- Rate limiting: rightmost `X-Forwarded-For` behind a trusted proxy, otherwise per login ID plus a shared ceiling;
  LRU eviction. Request bodies are read with a byte counter. Setup refuses before hashing once done.
- Failed sign-ins with unknown login IDs go to the server log instead of the append-only audit log.
- Audit details stay small (master reorder stores a digest; imports store counts and samples); custom-field changes are
  audited as `[{field, from, to}]`; custom-field keys may not contain password/token/secret/hash/cookie.
- Removing a custom field no longer blocks editing lines that have a value for it (stored values are kept).
- Default units are created at setup; the entry dialog explains when no units exist.
- Invitation/reset links use `PUBLIC_ORIGIN` when set and warn when created on `localhost`.
- Phones: the "More" screen lists duplicates, masters, users, audit and help (they were unreachable without the sidebar).
- Scanner stops the camera when closed during start-up; "−" no longer turns "not counted" into 0; timeouts are reported
  as "unknown whether saved", and a replayed create with later edits switches to editing instead of discarding them.
- Demo mode validates input with the server schemas, keeps the server's rules for custom fields and line imports, and
  shows a real SHA-256 for exports.
- Barcode search matches codes containing `_ % \`; CSV import accepts Shift_JIS files up to the documented 2 MB.
- Restore refuses any non-empty target (including audit rows) with the table names.
- Re-audit (cycle 2): line edits keep custom-field values the client did not send (`""` clears); a replayed create that
  someone else edited meanwhile shows the conflict comparison; closing locks the session before counting; anonymous
  requests are rejected before their body is read; explicit READ COMMITTED; draft exports do not lock counting.
- Re-audit (cycle 3): a replayed create keeps version 1 as the edit base, so a plain Save after a conflict can never
  overwrite another user's change; values typed into removed custom fields are refused; kept values of removed fields
  give way at the size limit; large import bodies are refused for non-admins before being read.

### Changed while preparing publication (2026-12-03)

- Example barcodes use the GS1 restricted-circulation range (`2012345678903`), so no example can match a real product.
- Row-lock tests for closing vs. saving lines, run only on a PostgreSQL server; `pnpm test:postgres:local` and
  `pnpm smoke:compose` run the server suite and the Compose stack in throwaway environments and verify the clean-up.
- `E2E_BROWSER_CHANNEL=chrome` runs the end-to-end tests in the installed Chrome; the e2e server deletes its
  temporary database when stopped.
- `pnpm check:secrets` also finds personal home-folder paths, e-mail addresses, PNG text metadata and very large files,
  and can scan exactly the files of a publication allow-list (`--files-from`).
- READMEs shortened for beginners: start in 3 steps, costs, deployment as steps only.
