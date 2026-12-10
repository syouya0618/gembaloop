# Verification record / 検証記録

Date: 2026-12-03 · Environment: macOS (Apple silicon, arm64), Node.js 24.13.0, pnpm 10.33.2, Next.js 16.4.6,
PGlite 0.6.1. Sections 1–6 were run **locally**; section 0 is the continuous integration on GitHub Actions. The app has
not been deployed to any hosting provider; only the browser demo is published, on GitHub Pages (§6h).
§1〜§6 はローカルで実行した結果、§0 は GitHub Actions の CI の結果です。アプリはどこにも配備しておらず、公開しているのは
GitHub Pages 上のブラウザだけで動くデモだけです（§6h）。

Legend: **PASS** = executed and passed · **CI PASS** = passed in GitHub Actions (§0) · **NOT VERIFIED** = not executed
(reason given) — never counted as passed.

## 0. Continuous integration (GitHub Actions)

`.github/workflows/ci.yml` runs on every push and pull request. First run: 2026-12-03, commit `83948e6`, run
`47019908896` — **all four jobs passed** (job-level result; test counts were not copied from the job logs):

| Job                                                        | What it proves                                                                                                                                              |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typecheck, lint, unit + database tests, build, repo checks | the gates of §1 on Linux with a fresh `pnpm install --frozen-lockfile`                                                                                      |
| Workflow on a real PostgreSQL 17 server                    | the full workflow suite through the `pg` driver as the restricted runtime role, including the two row-lock tests that PGlite cannot run (§6e)               |
| Docker image builds and the compose stack starts           | image build, both containers healthy, `/api/v1/health`, the setup-code log line, app restart — **not** volume persistence, setup or backup in the container |
| End-to-end (Playwright, Chromium)                          | every spec in `tests/e2e/` on Playwright's bundled Chromium (one retry allowed in CI) — **not** WebKit/Safari, not a physical device                        |

Added 2026-12-04 (§6g): "Static demo for GitHub Pages" (`pnpm test:pages`: build, then `tests/pages/` against a local
server that behaves like GitHub Pages under the repository path; uploads the Pages artifact) on every push and pull
request, and "Deploy the static demo to GitHub Pages" for a push to `main` only, after every other job passed
(permissions `pages: write`, `id-token: write`). First run on `main`: merge commit `94f7570` (#2), run `47348907524` —
**all six jobs passed** (job-level result, read from the public Actions API without signing in; §6h).

## 1. Quality gates

| Gate                    | Command                                                    | Result                                                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type check              | `pnpm typecheck`                                           | PASS                                                                                                                                                                            |
| Lint + format           | `pnpm lint`                                                | PASS (234 files, 2026-12-04)                                                                                                                                                    |
| Unit tests              | `pnpm test:unit`                                           | PASS — 65 tests (domain 22, i18n/config/contrast 11, demo guide 8, HTTP limits 7, replay decision 5, barcode fixtures 4, PR description 4, import request 2, Pages base path 2) |
| Database tests (PGlite) | `pnpm test:db`                                             | PASS — 66 tests (RLS & rules 36, workflow 17, review fixes 9, sign-in protection 3, stats parity 1)                                                                             |
| pg driver over wire     | `pnpm test:pg-wire`                                        | PASS — 17 tests (full workflow through the production `pg` driver)                                                                                                              |
| All of the above        | `pnpm test`                                                | PASS — 148 tests, 15 files (+4 skipped: the two row-lock tests run only on a PostgreSQL server)                                                                                 |
| Production build        | `pnpm build`                                               | PASS, no warnings                                                                                                                                                               |
| Static demo build       | `pnpm build:pages`                                         | PASS, no warnings (§6g)                                                                                                                                                         |
| Static demo browser     | `pnpm test:pages`                                          | Runner: NOT VERIFIED here — see §7; the same steps passed through Playwright MCP against the same local Pages server (§6g). CI job `pages`                                      |
| Secret scan             | `DENYLIST_FILE=<file outside the repo> pnpm check:secrets` | PASS — 287 files of the change set, 21 deny-list terms: one expected match, the copyright holder in LICENSE (§6f)                                                               |
| Docs check              | `pnpm check:docs`                                          | PASS — 39 Markdown files, 4 SVG images (links incl. HTML images, `pnpm` scripts, configuration names, `docs/*.md` paths in code, self-contained SVG)                            |
| Licenses                | `pnpm check:licenses`                                      | PASS — 41 production packages; 2 reviewed exceptions recorded in THIRD_PARTY_NOTICES.md                                                                                         |
| PostgreSQL server tests | `pnpm test:postgres` on a PostgreSQL 17 server             | **CI PASS** (§0). The local throwaway-cluster script `pnpm test:postgres:local`: NOT VERIFIED — see §7                                                                          |
| End-to-end runner       | `pnpm test:e2e`                                            | **CI PASS** on Chromium (§0). Local runner: NOT VERIFIED — see §7 (the same flows were exercised in a browser, §3)                                                              |
| Docker Compose          | `pnpm smoke:compose` (throwaway project)                   | **NOT VERIFIED** — see §7. CI checks a smaller part (§0)                                                                                                                        |

`pnpm verify` runs these gates in order and prints PASS / FAIL / NOT RUN for each.

## 2. Fresh checkout reproduction

The repository was copied without `node_modules`, `.next`, `data`, `backups`, `public/vendor` and build caches, then:

1. `pnpm install --frozen-lockfile` → PASS; `postinstall` copied the zxing WebAssembly file after verifying its checksum.
2. `pnpm build` → PASS. The first run printed 3 Turbopack tracing warnings (`src/server/db/migrate.ts` read the
   project directory dynamically); fixed with `turbopackIgnore` hints, rebuild without warnings.
3. `pnpm start` **without any configuration** → `/api/v1/health` = `{"mode":"demo-only","database":"not_configured"}`,
   `/` → 307 `/welcome`, `/demo` → 200, `/login` → 307 `/welcome`, `/api/v1/sessions` → 503.
4. `DATABASE_URL=pglite:./data/inventory-hub pnpm start` (same value as `env.example`) → health `shared`, `database: ok`,
   `pendingMigrations: 0`; `/` → 307 `/setup`; setup-code banner printed once in the log; `data/inventory-hub` created.

## 3. Browser scenarios (production build, Chromium via Playwright MCP)

All PASS:

- **Setup**: wrong setup code rejected; correct code creates the admin; calling setup again → HTTP 410.
- **Invitations**: link token removed from the address bar after opening; second use rejected.
- **CSV import**: strict mode rejects the whole file on one bad row; "valid rows only" imports the rest; preview shown first.
- **Sessions**: create with planned lines from the item master; completion rate shown.
- **Concurrent editing** (two browser contexts): conflict dialog shows the saved value (120) next to the user's value (80);
  nothing overwritten silently; the other device sees changes through polling.
- **Offline**: save while offline shows an error and keeps the input; retry + double click creates exactly 2 lines (idempotent).
- **Duplicates**: group shown, marked reviewed with a note.
- **Viewer**: UI read-only; API writes → 403; `/users`, `/audit` → 403.
- **CSRF**: `text/plain` POST → 415.
- **Close**: requires acknowledgement when lines are not counted; worker edit after close → 409; admin correction allowed.
- **Reopen** then close again; **final export** CSV (with/without BOM) and JSON; re-download byte-identical.
- **Exported lock**: reopen → 409 `invalid_status`; edit → 409 `session_locked`; second final export → 409.
  Viewer can download the final export.
- **Delete / restore** a session (typed name + reason); audit log chain verification OK.
- **Demo mode**: 0 requests to `/api/*`; data persists after reload; reset works.
- **Preferences**: theme and language persist and render on the server (no flash).
- **Barcode from photo**: decoded with the native detector and with the self-hosted zxing fallback (`?zxing`, wasm loaded
  from `/vendor/zxing/`); camera permission denied → manual/photo fallback shown.
- **PWA**: manifest, service worker, icons, offline page → 200. Security headers (CSP with nonce, frame, referrer,
  permissions policy) present.

## 4. Design, responsiveness and accessibility

- Screenshots of every main screen in **dark and light** at 1440 px (desktop), 1180 px (iPad landscape), 820 px (iPad portrait)
  and 430 px (phone): [`screenshots/`](screenshots/). No horizontal overflow at any of these widths.
- Compared side by side with the project's design mock (visual comparison, not pixel diff): layout, navigation, tokens
  (Midnight Steel / Arctic Steel), cards, tables and entry dialog follow the mock. Wireframe view: `dashboard-wireframe-desktop-1440.png`.
- axe-core (WCAG 2 A/AA rules) on every screen in both themes: 0 violations.
- Colour contrast of all text/background token pairs is checked by a unit test (≥ 4.5:1).
- User-guide images: [`../images/`](../images/) (fictional data only).

## 5. Backup and restore

1. `pnpm db:backup` → file created with permissions 600.
2. `pnpm db:restore -- <file> --confirm` into the **same** (non-empty) database → refused.
3. Restore into a new embedded database → 91 rows inserted, row counts and audit hash chain verified.
4. App started on the restored database: sign-in, sessions, exports present; audit log (58 events) verified.
5. A backup with a modified audit row is refused (db test).

## 6. Detection power (fail-red checks)

| Check                         | Mutation                                                           | Result                                                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Import mapping regression     | Reverted the `z.partialRecord` fix                                 | test failed → fix restored (byte-identical) → pass                                                                                                   |
| Contrast test (AI-guide demo) | Light `--accent` set to `#4aa3df`                                  | failed (2.76:1) → `#1f5aa6` passed → original restored byte-identical → pass                                                                         |
| Secret scan                   | Planted private key, real-looking password URL, deny-list term     | each reported, exit 1                                                                                                                                |
| Secret scan (real catch)      | —                                                                  | first run over the new docs found 2 lines with a deny-listed term and one example URL with a non-placeholder password; rewritten, re-scan 0 findings |
| Sign-in lockout               | 10 failures                                                        | correct password refused, other IDs unaffected                                                                                                       |
| Migration 0002                | Ran the rules tests without `0002_hardening.sql`                   | 4 tests failed (PUBLIC execute, pg_temp search path, lock trigger order, links of a disabled admin) → file restored byte-identical → pass            |
| Review fixes                  | Reverted the custom-field merge and the reorder audit digest       | 2 tests failed → both files restored byte-identical → pass                                                                                           |
| Rate limiter                  | Used the leftmost `X-Forwarded-For` entry                          | test failed → restored byte-identical → pass                                                                                                         |
| Docs paths in code            | Re-introduced a link to a missing `docs/customization/branding.md` | `check:docs` reported it → restored byte-identical → pass                                                                                            |

## 6b. Independent review, cycle 1 (2026-12-03)

The planned external auditor could not be started from the build environment. Two independent reviewers without the
implementer's context (read-only; code and the written requirements only) reviewed (a) database/server security and
(b) acceptance coverage, client behaviour, docs vs code and confidentiality. Result: no P1; 8 P2; 24 P3; INFO notes.
Handling:

- **Fixed and covered by tests**: database hardening (`0002_hardening.sql`), rate limiting, chunked body limit, audit
  size limits, custom-field keys and removal, restore emptiness check, barcode search, default units, unknown-ID audit
  noise, export/close race (lock; the race itself needs a PostgreSQL server), demo-port validation and parity.
- **Fixed and checked in the browser** (production build, Playwright MCP): phone "More" menu (duplicates, masters,
  users, audit reachable at 430 px; hidden on desktop; no horizontal overflow); default units after setup through the
  UI (個・箱・枚・kg); "−" on a not-counted line keeps it not counted; invitation link on `127.0.0.1` shows the
  warning, and with `PUBLIC_ORIGIN` set it does not; demo mode refuses an empty retention period (value kept) and
  shows a 64-hex SHA-256 for a new export; axe-core (WCAG 2 A/AA) on the phone settings and count screens in both
  themes: 0 violations. Phone settings screenshots in `screenshots/` were retaken with the new menu.
- **Fixed, not executed**: scanner stream stop on early close (needs a camera), timeout/replay handling in the entry
  dialog (needs a slow server), Docker backup directory and Docker backup/restore steps (needs Docker).
- **Documented instead of changed**: trust boundary of the runtime role (ADR 0002), audit chain limits, sliding
  sessions, viewer user directory, owner credentials in the web process (docs/architecture/security.md); item master
  has no manual ordering and the template is named `env.example` (maintainer decisions before publication).

## 6c. Re-audit, cycle 2 (2026-12-03)

A fresh reviewer checked the cycle-1 fixes: no P1; 2 P2 and 5 P3, all introduced or left by the fixes, all fixed:

- P2: a tab with older workspace settings could erase a custom-field value on edit → edits now start from the stored
  values (a key not sent is kept, `""` clears); db test + fail-red.
- P2: a replayed create whose line had meanwhile been edited by someone else could be overwritten → now shows the
  normal theirs/mine conflict (only the user's own later typing is adopted silently). Not executed (needs a slow server).
- P3: replay comparison uses the validated (trimmed) values; close locks the session before counting pending lines;
  anonymous requests are rejected before their body is read (checked: a 3 MB invalid-JSON body without or with a
  bogus session cookie → 401, not 400); network-failure text no longer claims "nothing was saved"; the search_path test
  now covers every function.
- INFO adopted: explicit `READ COMMITTED` transactions in the `pg` driver; draft exports do not lock the session; a
  leading BOM in request bodies is ignored. The reviewer's lock-order analysis found no deadlock between line writes,
  exports and session state changes under READ COMMITTED (reasoning; the two row-lock tests of §6e later passed on
  PostgreSQL 17 in CI, §0).

## 6d. Re-audit, cycle 3 — final (2026-12-03)

Scope: only the cycle-2 changes. No P1; 1 P2; 6 P3. All fixed; no further audit cycle (the contract allows three).

- **P2 — root cause:** the replayed-create branch (added in cycle 1, changed in cycle 2) took the server's _latest_
  version as the base for further editing. With a conflict shown, a plain Save then sent that latest version and
  overwrote the other user's change. Fix: the decision is now a pure function (`src/client/entry-replay.ts`,
  `replayOutcome`) that always keeps version 1 — the version this user's own create produced — as the edit base, so a
  plain Save gets the normal version conflict and only "overwrite with mine" (explicit) can replace their change. Five
  unit tests; fail-red: with the server's version as base the conflict test fails.
- P3: a value typed into a removed custom field is refused (422) instead of being dropped silently; kept values of
  removed fields give way when they would push a line over the size limit (db test, fail-red); a replayed create of a
  line deleted meanwhile is reported, not shown as saved; the conflict comparison lists custom fields; large import
  bodies are refused for non-admins before being read (and the refusal is audited like other denials), and the CSV is
  parsed only after the role check; the BOM is written as `\uFEFF` everywhere (seven files contained the invisible
  character) and has a unit test.
- Checked live after the fixes: anonymous 3 MB import body → 401; admin import preview → 200.

## 6e. Publication preparation (2026-12-03)

- Example barcodes now use the GS1 restricted-circulation range (prefix 20, never assigned to a retail product):
  fixture `ean13-2012345678903.png` regenerated (the other two fixtures came out byte-identical), CSV template and the
  e2e import data updated, `docs/images/masters.png` retaken with fictional data. Barcode unit test: PASS.
- Two row-lock tests added to the shared workflow suite; they run only against a PostgreSQL server (PGlite has one
  connection): closing waits for a line that is still being saved and then counts it, and a line saved while the
  session is being closed waits and is then refused. Not executable locally; **passed on PostgreSQL 17 in CI** (§0).
- `pnpm test:postgres:local` and `pnpm smoke:compose` create throwaway environments and verify their own clean-up.
  Here only their refusal paths could run: initdb denied → reported FAIL, temporary folder removed; Docker unreachable →
  stopped before creating anything.
- `scripts/e2e-server.ts` now deletes its temporary database when stopped (checked: started, healthy, SIGTERM to the
  process group → folder and setup-code file removed). Playwright stops it with SIGTERM (`gracefulShutdown`).
- `pnpm check:secrets` also reports personal home-folder paths, e-mail addresses outside example/no-reply domains, PNG
  text metadata and files over 2 MB, and can scan exactly the files of a publication allow-list (`--files-from`).

## 6f. Demo guide, README walkthrough, pull request check (2026-12-03, local)

- Unit: `tests/unit/demo-guide.test.ts` (8) and `tests/unit/pr-body.test.ts` (4) PASS. Fail-red: marking `verifyAudit`
  as a demo operation failed 2 tests; removing `logout` from the capability map failed the type check; both restored
  byte-identical. The PR check script refuses an empty description (exit 1) and accepts a "Not applicable" reason (exit 0).
- Browser (production build, demo-only mode, Playwright MCP, Chromium): the new e2e path step by step — photo scan of
  `qr-B-0720.png`, three quantities (one of them 0), two duplicate groups reviewed, close, final export, CSV download
  (all three item codes present), all steps done, five server-only features listed, Start over back to 9 / 12 — with
  **0 requests** to `/api` or another host. axe-core (WCAG 2 A/AA) on the demo dashboard with the guide open: 0
  violations in light/ja 1440, dark/ja 430, light/ja 430, dark/en 820 and light/en 1180, no horizontal overflow (a planted
  low-contrast element was reported, so the scan works). The e2e spec itself: collected by `playwright test --list`
  (18 tests), **not run** by the Playwright runner here — CI runs it.
- Replay of the two new e2e tests (2026-12-04, same build and mode, Playwright MCP, Chromium, 1280 × 720, `ja-JP`):
  the spec's own locators and Japanese texts, in strict mode, from a cleared browser: all 26 checks of the main path
  passed, 0 requests to `/api` or another host; README links `/demo` → 200 and `/` → 200 after the redirect to
  `/welcome`, guide visible. Controls: the same text check is false for a wrong count, and the request watcher caught
  a deliberate `fetch('/api/v1/health')`. Every Japanese text the spec looks for exists in `src/i18n/ja.ts`. This is
  still not the Playwright runner; only CI proves the spec passes.
- Demo-only mode (the proposed way to publish a demo, ADR 0011): `/`, `/login`, `/setup`, `/app` → 307 `/welcome`;
  setup, sign-in and data API → 503 `not_configured`; no data folder created.
- README walkthrough SVGs rendered through `<img>` in Chromium at 720 px and at a 430 px viewport (398 px wide, no
  overflow); all four scenes legible. `<picture>` picks the still SVG under `prefers-reduced-motion: reduce` (checked by
  emulation; the media query inside the SVG alone is not applied by Chromium to images, hence the separate file).
  `pnpm check:docs` checks they contain no script, handler or external reference; fail-red in a throwaway tree outside
  the repository: a missing `srcset` and `src` image, an SVG with `<script>`, one with an `onload` handler, one with an
  external `url(…)` and one without title/description were all reported, a valid animated SVG and an image inside a code
  block were not.
- Publication scan of the change set (`check:secrets --files-from`, 287 files, both deny-lists kept outside the
  repository): the only match is the copyright holder line in `LICENSE`, set by the owner when publishing (expected);
  no new or changed file matched.
- Dashboard screenshots retaken with the guide (2026-12-04, same build and mode, Playwright MCP, Chromium, Japanese,
  fresh demo data 9 / 12, guide details closed): the eight `screenshots/dashboard-{dark,light}-*.png` and
  `dashboard-wireframe-desktop-1440.png`, same sizes as before (1440 × 1060, 1180 × 820, 820 × 1180, 430 × 932), no
  horizontal overflow at any width. `docs/images/dashboard-{dark,light,phone}.png`
  are byte-identical copies of the dark/light desktop and dark phone shots. All nine were checked by eye: fictional data
  only. Other screens do not show the guide and were left unchanged.

## 6g. Static demo for GitHub Pages (2026-12-04, local)

- Build: `pnpm build:pages` (Vite 8.4.1, 154 modules, no warnings) → `.build/pages`: 16 files — the demo page and one
  copy per screen (identical bytes), the forwarding `index.html`, `404.html`, one JS bundle (535 kB), the barcode reader
  chunk, CSS, the icon and `vendor/zxing/zxing_reader.wasm`; no sourcemaps.
- Build guard, with controls (scratch entries outside the repository, built in memory with the same config): the real
  entry builds; an entry importing `next/headers` fails with "has no stand-in in the static demo"; one importing
  `src/server/config.ts` fails with "must not be in the static demo".
- `scripts/serve-pages.ts` (checked with `curl`): `/inventory-hub-oss/` 200; `…/demo` 301 → `…/demo/`; `…/demo/` and
  `…/demo/count/` 200; an unknown screen, `/demo/` outside the repository path and an encoded `../` 404; the WebAssembly
  file is served as `application/wasm`.
- Browser (Playwright MCP, Chromium, 1280 × 720, `ja-JP`, a fresh browser context per test), the steps of
  `tests/pages/static-demo.spec.ts` with its own locators and texts:
  - main path under the Pages path: 30 checks passed — photo scan of `qr-B-0720.png` through the WebAssembly reader
    (loaded from `/inventory-hub-oss/vendor/zxing/`), three quantities, two duplicate groups, close, final export, CSV
    with all three item codes, five server-only features, Start over back to 9 / 12 at `/inventory-hub-oss/demo/`;
    **0 requests** to another host, to `/api/` or outside the repository path. Controls: the same text check is false
    for a wrong count, and the watcher caught a deliberate request to `/vendor/zxing/…` without the repository path;
  - settings: the "体験する" link is `/inventory-hub-oss/demo`, "デモを初期化" reloads there with the data reset;
  - every navigation target of the app (8 paths) reloads with 200 and shows `main`; the site root forwards to `demo/`;
    an unknown screen answers 404 with a link back to the demo;
  - offline (`setOffline`): a quantity saved and the guide updated through the app's own link, kept after a reload;
  - added the same day, replayed from the rebuilt artifact (same bundle hash), 42 checks passed: the WebAssembly request
    is `/inventory-hub-oss/vendor/zxing/zxing_reader.wasm` → 200 `application/wasm` (no request without the prefix);
    the second screen reached through the app's link (`…/demo/count`) and reloaded answers 200 and shows that screen
    with its data; every navigation target now has to show its own screen (its link is `aria-current="page"`), not only
    `main`; two unrelated `localStorage` keys of "another site" on the same origin (all Pages sites of one account
    share `<account>.github.io`) are unchanged after the guide reset and after the settings reset. Controls: the reset
    does rewrite the demo's own key; clearing the whole origin would be caught; on the sessions screen the count link
    is not current;
  - the `<meta>` Content-Security-Policy has `connect-src 'self'`, and a `fetch` to another host is refused;
  - axe-core 4.14.1 (WCAG 2 A/AA) on `demo/`, `demo/count/`, `demo/sessions/`: 0 violations. One screenshot of the
    dashboard (light, 1280 px) checked by eye: same layout, colours and fonts as the light desktop dashboard screenshot.
- The Next.js `/demo` after the shared changes (production build, demo-only mode, same MCP replay): 33 checks passed —
  the main path, the WebAssembly file still from `/vendor/zxing/`, both resets back to `/demo`, the settings link
  `/demo`; 0 requests to `/api` or another host. `playwright test --list` still collects the same 18 tests; the static
  suite adds 5 (`playwright.pages.config.ts`). The Playwright runner itself cannot start here (§7); CI runs both.
- Publication scan of the 16 output files and of the 24 files of the change set (`check:secrets --files-from`, built-in
  patterns: keys and tokens, home-folder paths, e-mail addresses, PNG metadata, large files): nothing found; a targeted
  search of the bundle for absolute paths, account names and e-mail domains found nothing. Deny-list pass (both
  out-of-repository lists of §6f, 21 terms): 0 matches in the 24 files and in the 16 output files; control: the same
  run on `LICENSE` reports the expected copyright holder line, so the lists were applied. The only external URL
  constants in the bundle are library defaults also present in the Next.js build (the barcode reader's CDN default,
  overridden by `locateFile` and blocked by the CSP; React's error links).
- `scripts/check-docs.ts`: `PAGES_BASE` and `PAGES_PORT` added to its list of tooling variables that are not app
  settings (like `E2E_PORT`); before that the docs check failed on them.

## 6h. Published demo on GitHub Pages (2026-12-04, live)

Pull request #2 was merged as `94f7570`; on `main` the CI run `47348907524` passed all six jobs, including the deploy job
(§0). The demo is linked at the top of both READMEs (`/inventory-hub-oss/demo/` on the account's Pages site).

- Same build: the public comparison of the pull request's last commit `cb42c29` with `94f7570` lists no changed file;
  `pnpm build:pages` on that tree gives the asset names the live page uses, and the live `demo/index.html`, JS bundle
  and `vendor/zxing/zxing_reader.wasm` are byte-identical to the local build (SHA-256).
- Browser (Playwright MCP, Chromium, a new browser context per run: no cookies or stored data, not signed in):
  - `ja-JP`, the main path of `tests/pages/static-demo.spec.ts` on the live site, 33 checks passed: the site root
    forwards to `demo/`; the guide starts at 3 not counted, 2 duplicate groups, 9 / 12; photo scan of `qr-B-0720.png`
    through the WebAssembly reader (`/inventory-hub-oss/vendor/zxing/zxing_reader.wasm` → 200 `application/wasm`);
    quantities; both duplicate groups; close; final export; the downloaded CSV contains all three item codes; Start over
    goes back to 9 / 12 at `…/demo/`, rewrites the demo's own key and keeps two keys of "another site"; its own keys
    all start with `inventory-hub-`; the CSP has `connect-src 'self'`. **0 requests** to another host, to `/api/` or
    outside the repository path, and no response of 400 or more. Control: the demo's key changed on Start over.
  - In that run the console showed one "Failed to load resource: … 404" with no matching response in the page's
    network events. It did not come back in ten further runs (the site root five times, `demo/`, `demo/settings/`, the
    scan steps, the steps after the scan twice). Possibly the browser's own request for the origin's `/favicon.ico`,
    which answers 404 — not verified.
  - `en-US`: the page and the guide are in English (`lang="en"`), 9 / 12; an unknown screen answers 404 with a link
    back to `/inventory-hub-oss/demo/`.
  - `de-DE`: Japanese (the fallback); _Settings & setup_ → English switches to English, which stays on the dashboard
    (cookie `ih_locale`, path `/`).
- Not checked on the live site: offline use and the accessibility scan (covered by `tests/pages/` in CI, Chromium
  only), Safari and physical devices (§7).

## 7. NOT VERIFIED (and why)

| Item                                                                   | Reason in the build environment                                                                                                                  | How to verify                                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Docker Compose: volume persistence, setup, backup inside the container | Docker daemon not reachable from the sandbox; the CI job `docker` covers only build, start, health and restart (§0)                              | `pnpm smoke:compose`                                                                   |
| Local throwaway PostgreSQL cluster script                              | A native PostgreSQL server could not start in the sandbox (shared memory denied). The server tests themselves pass in CI (§0)                    | `pnpm test:postgres:local`                                                             |
| Playwright runner on this machine                                      | The runner's Chromium could not launch in the sandbox; flows were run through Playwright MCP (§3) instead. The specs pass in CI on Chromium (§0) | `E2E_BROWSER_CHANNEL=chrome pnpm test:e2e` (installed Chrome)                          |
| New e2e tests of §6f (demo main path, README links)                    | Runner cannot start in the sandbox; the same steps were run through Playwright MCP (§6f)                                                         | CI job `e2e`, or `E2E_BROWSER_CHANNEL=chrome pnpm test:e2e`                            |
| "Pull request checks" workflow and README rendering on GitHub          | Nothing was pushed and no pull request was opened (the relative paths in `<source srcset>` are untested on GitHub)                               | open a draft pull request                                                              |
| Static demo tests (`tests/pages/`) by the Playwright runner            | Runner cannot start in the sandbox; the same steps were run through Playwright MCP against the same local Pages server (§6g)                     | CI job `pages`, or `E2E_BROWSER_CHANNEL=chrome pnpm test:pages`                        |
| Published demo (GitHub Pages) on Safari and physical devices           | Checked on the live site in Chromium only (§6h); no physical devices                                                                             | open the demo linked at the top of the README in Safari on iPad/iPhone, and on Android |
| `pnpm dev` (development server)                                        | Turbopack's file watcher (FSEvents) cannot start in the sandbox; production `pnpm start` verified                                                | run `pnpm dev`, open `/demo`                                                           |
| Live camera, PWA install, iOS/iPadOS Safari, Android                   | No physical devices                                                                                                                              | HTTPS + real devices                                                                   |
| Cloud hosting (any provider), HTTPS proxy, Secure cookies              | Deployment not authorised in this task                                                                                                           | [cloud.md](../deployment/cloud.md)                                                     |
| Windows / PowerShell instructions                                      | macOS only                                                                                                                                       | Follow the quick start on Windows                                                      |
| Large data volumes / many concurrent users                             | Not benchmarked (password hashing measured: ≈ 43 ms per hash)                                                                                    | Load test with your own fictional data                                                 |

## 8. Reproduce

```bash
pnpm install --frozen-lockfile
pnpm verify                 # typecheck, lint, tests, build, secret/docs/license checks
pnpm verify -- --e2e        # plus Playwright (needs browsers)
pnpm test:postgres:local    # real PostgreSQL in a throwaway local cluster (needs initdb/pg_ctl/psql)
pnpm smoke:compose          # Docker Compose stack in a throwaway project (needs Docker)
E2E_BROWSER_CHANNEL=chrome pnpm test:e2e   # Playwright with the installed Google Chrome
```
