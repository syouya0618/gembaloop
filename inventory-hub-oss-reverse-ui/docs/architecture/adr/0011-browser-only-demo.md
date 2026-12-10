# ADR 0011 — Demo mode runs entirely in the browser

## Decision

`/demo` uses `src/client/demo/demo-port.ts`, an implementation of the same `DataPort` interface as the real API, over
fictional data (`seed.ts`) stored in the visitor's `localStorage`. It reuses the domain modules (validation, permissions,
statistics, duplicate grouping, CSV/JSON export, CSV import planner). It makes **no API calls** (checked in a browser by
recording network requests: 0 requests to `/api`; `tests/e2e/demo-and-ui.spec.ts` automates this and runs in CI on
Chromium — see docs/verification), needs no account or database, and can be reset in _Settings_ or from the demo guide.

## Keeping the demo honest

- **Every operation is classified.** `src/client/demo/capabilities.ts` marks each `DataPort` operation `"demo"` or
  `"server-only"`; the type check fails until a new operation is classified, and `tests/unit/demo-guide.test.ts` checks
  that the demo refuses exactly the server-only ones (`demo_unavailable`).
- **The main path is guided and tested.** The demo dashboard shows a guide — scan and count → review duplicates → close,
  finalise and export CSV — whose step states come from the same statistics as the dashboard (`src/client/demo/guide.ts`).
  The e2e test walks this path, downloads the final CSV, starts over, and fails on any request to `/api` or another host.
- **Differences are named.** The guide lists what needs a server: first-run setup and sign-in, users and invitations,
  changing your own name and password, the audit-log tamper check, and backups.
- **Pull requests keep it in step.** The PR template asks whether the demo was updated (or why not); a CI job checks the
  answer (CONTRIBUTING.md).

## Static build for GitHub Pages (2026-12-04)

`static-demo/` builds the same demo into plain files with Vite (`pnpm build:pages` → `.build/pages`): the same
`<AppRoot>`, screens and demo data port. Only `next/link` and `next/navigation` are replaced, by two small stand-ins in
that folder (the browser URL is the router); the build fails if a screen imports any other Next.js module or server
code. The language and theme come from the same cookies, read in the browser instead of on a server.

- **Repository path.** Everything lives under `PAGES_BASE` (the repository name, e.g. `/inventory-hub-oss/`). `AppRoot`
  takes it as its base, so links, both demo resets and the barcode reader's WebAssembly file stay under it; the Next.js
  app keeps `/demo` and `/vendor/zxing/`. Every screen has its own `demo/<screen>/index.html`, so reloads and deep links
  answer 200; `index.html` forwards to `demo/`; `404.html` links back to the demo.
- **No network.** A `<meta>` Content-Security-Policy keeps `connect-src 'self'`; there is no service worker, analytics,
  account or API. Data stays in the visitor's `localStorage`, as in `/demo`.
- **Tested as Pages serves it.** `tests/pages/static-demo.spec.ts` runs against `scripts/serve-pages.ts`, which behaves
  like GitHub Pages (repository path only, folder redirects, 404 page): the main path with the WebAssembly reader
  fetched under the repository path, both resets, a second screen reloaded and every navigation target showing its own
  screen, offline counting, the CSP and an accessibility scan. Its request watcher also fails on any request outside the
  repository path.
- **Shared origin.** All Pages sites of one account share `<account>.github.io`, so `localStorage` and the language
  and theme cookies are shared with the account's other sites. The demo only uses keys starting with `inventory-hub-`,
  and its resets rewrite only its own key; the tests check that another site's keys survive both resets.
- **In step with every change.** The CI job "Static demo for GitHub Pages" builds and tests it on every push and pull
  request. The job `deploy-pages` publishes it only for a push to `main` after every job passed, with `pages: write`
  and `id-token: write` as its only permissions, to the `github-pages` environment.
- **Cost.** GitHub Pages is part of GitHub Free for public repositories, and standard GitHub-hosted runners are free in
  public repositories (GitHub Docs, checked 2026-12-04:
  [Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits),
  [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)). Limits: a published
  site of at most 1 GB (this one is about 1.6 MB) and a soft bandwidth limit of 100 GB per month. No paid plan, add-on
  or larger runner is used.
- **Owner steps before the first deployment** (repository settings, not code): Settings → Pages → Source: **GitHub
  Actions**; Settings → Environments → `github-pages` → deployment branches: `main` only. Until Pages is enabled the
  deploy job fails. Published since 2026-12-04 (#2) and linked at the top of both READMEs (docs/verification §6h).

## Publishing the demo on a Node.js host (alternative — nothing is published)

Reusing the normal app instead of the static build: run it **without `DATABASE_URL`** ("demo-only" mode) on any Node.js host.
Checked locally on the production build (2026-12-03): `/`, `/login`, `/setup` and `/app` redirect to `/welcome`;
`POST /api/v1/setup`, `POST /api/v1/auth/login` and `GET /api/v1/sessions` answer 503 `not_configured`; no database or
data folder is created. Visitors' changes stay in their own browser and **Start over** resets them. Set no secrets, no
`DATABASE_URL`, no paid add-ons; a free tier that sleeps is fine for a demo. **Safety condition:** some hosts set
`DATABASE_URL` by themselves when a database add-on is attached — then the "demo" would be a shared installation waiting
for its first administrator. Attach no database, and after every deployment check that `/api/v1/health` answers
`"mode":"demo-only"`. Afterwards link the URL at the top of the README.

Next.js' own static export is not used: the demo layout reads the language and theme cookies on the server
(`force-dynamic`) and the app has API routes, hence the separate client-only entry point above.

## Consequences

Anyone can try the full workflow safely; demo data can never mix with shared data. User management, audit verification and
backups are server features and are shown as unavailable in the demo.
