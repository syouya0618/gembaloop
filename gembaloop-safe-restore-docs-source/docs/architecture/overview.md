# Architecture overview

[日本語](overview.ja.md)

GembaLoop is one Next.js application backed by PostgreSQL. Its defining decision is that **all business behaviour lives in a runtime-neutral core** that runs both on the server and, unchanged, inside the browser for the demo.

## The big picture

```mermaid
flowchart LR
  subgraph Browser
    Screens["Screens<br/>src/client/screens"]
    Port{{"Port interface<br/>src/client/port.ts"}}
    HttpPort["HttpPort"]
    DemoPort["DemoPort"]
    PGliteB[("PGlite in IndexedDB")]
    Screens --> Port
    Port --> HttpPort
    Port --> DemoPort
  end
  subgraph Server["Server (Next.js)"]
    Route["POST /api/v1/ops/{name}<br/>session · CSRF · rate limit"]
    PG[("PostgreSQL<br/>role gl_app · RLS")]
    Files[("Private photo volume")]
  end
  subgraph Core["src/core (shared, runtime-neutral)"]
    RunOp["runOp<br/>roles · Zod · transaction · audit"]
    Ops["Operations<br/>src/core/ops"]
    Rules["Domain rules<br/>src/core/domain"]
    RunOp --> Ops --> Rules
  end
  HttpPort -->|HTTPS| Route --> RunOp
  DemoPort --> RunOp
  Ops -->|"/app"| PG
  Ops -->|"/app"| Files
  Ops -->|"/demo"| PGliteB
```

`/app` and `/demo` render the same screens. The only difference is which `Port` implementation sits underneath.

## Layers

| Layer | Directory | Responsibility | May import |
|---|---|---|---|
| Domain rules | `src/core/domain` | Pure functions: dates, recurrence and rotation, the improvement state machine, checklist evaluation, CSV safety, zone state | Nothing environment-specific |
| Operations | `src/core/ops` | Every business action: roles, input schema, SQL, audit, notifications | Domain, the `Db` and `Env` ports |
| Schema | `src/core/schema` | Migrations: tables, grants, RLS policies, triggers | — |
| Shared infrastructure | `src/core/*.ts` | Database port, crypto helpers, backup and restore, seed data, the contract schemas, runtime-neutral adapters | — |
| Server | `src/server`, `src/app/api`, `src/proxy.ts` | Configuration, PostgreSQL adapter, authentication, sessions, CSRF, rate limits, file storage, image processing, the guarded outbound fetcher, security headers | Core, Node.js, `pg`, `sharp` |
| Client | `src/client` | Screens, shell, UI components, the two ports, the offline outbox | Core (types and pure rules), React |
| Pages | `src/app` | Thin Next.js entry points that mount the client or call the server | Client, server |

`src/core` must stay runtime-neutral. An ESLint rule and a unit test fail when it imports `node:*`, `pg`, `sharp`, `next/*`, `react`, `@/server/*` or `@/client/*`.

## Ports

The core never reaches for the environment directly. Two small interfaces decouple it.

**`Db`** ([`src/core/db.ts`](../../src/core/db.ts)) — "run this function in a transaction with this RLS context".

| Implementation | Used by |
|---|---|
| `createPgDb` (node-postgres) | The server with PostgreSQL |
| `createPgliteDb` (PGlite) | The browser demo, automated tests, and the server's evaluation mode (`GL_DB=pglite`) |

**`Env`** ([`src/core/ops/kit.ts`](../../src/core/ops/kit.ts)) — everything else an operation may need.

| Port | Server | Demo | Tests |
|---|---|---|---|
| `blobs` (photo bytes) | Files under `GL_DATA_DIR/blobs`, or the `gl.blobs` table | `gl.blobs` table | `gl.blobs` table |
| `images` (verify and re-encode) | `sharp` | Canvas | Type check only |
| `fetcher` (Inventory Hub) | Guarded HTTPS client | Fixture replay | Fixture replay or a stub |
| `secrets` (encrypt tokens) | Key from `GL_SECRET_KEY` | A fixed, public demo key | A fixed test key |
| `allowedOrigins`, `publicOrigin` | From configuration | Fixture origin, page origin | Test values |

## What happens on a request

1. The browser calls `POST /api/v1/ops/{name}` with the session cookie and the CSRF header.
2. The route checks that the operation exists, resolves the session, verifies origin and CSRF token, and applies the per-user rate limit ([`src/server/http.ts`](../../src/server/http.ts)).
3. `runOp` checks that the caller's role is allowed and validates the body against the operation's strict Zod schema ([`src/core/ops/index.ts`](../../src/core/ops/index.ts)).
4. A database transaction starts as role `gl_app`, with the caller's id and role as transaction-local settings. Row-level security now filters every statement.
5. The handler runs. Updates check the optimistic `version`; creates check the `clientRequestId`.
6. For a mutation, an audit entry is written in the same transaction.
7. The transaction commits and the result is returned as `{"data": …}`. Any failure becomes `{"error": {code, message, detail, requestId}}`.

In `/demo`, steps 1 and 2 do not exist: `DemoPort` calls `runOp` directly with the selected persona. Steps 3 to 7 are the same code against the in-browser database.

## Scheduling without cron

Recurring tasks are *materialised*: the server inserts the occurrences for the next 42 days and the day's in-app notifications. This reconciliation is idempotent — it only adds what is missing — and runs inside the server process at start-up and about every 10 minutes ([`src/server/runtime.ts`](../../src/server/runtime.ts)). Leaders can also trigger it with the `schedule.reconcile` operation. No external scheduler is involved. The same run removes expired sessions, old one-time tokens and stale rate-limit counters.

The server prepares itself lazily on the first request it receives, so the first reconciliation happens then.

## Offline behaviour

There is no offline sync. Three idempotent operations can wait in a device-side outbox when the server gives no response; everything else needs the server. The service worker caches only static assets and the data-free app shell. See [ADR 0006](../adr/0006-offline-outbox-not-sync.md).

## Technology

| Area | Choice |
|---|---|
| Framework | Next.js 16 (App Router), React 19, standalone output for Docker |
| Language | TypeScript, strict, with `noUncheckedIndexedAccess` |
| Styling | Tailwind CSS 4 and a small set of component classes; system fonts |
| Database | PostgreSQL through `pg`; PGlite (PostgreSQL compiled to WebAssembly) for the demo, tests and evaluation |
| Validation | Zod 4 |
| Images, QR | `sharp`; `qrcode` |
| Tests | Vitest, Playwright |

There is no ORM, no UI component library, no state-management library and no i18n framework. Production dependencies and their licences are listed in [`THIRD_PARTY_LICENSES.md`](../../THIRD_PARTY_LICENSES.md).

## Tests and checks

| Command | What it covers |
|---|---|
| `pnpm typecheck`, `pnpm lint` | Types; lint rules including the core import boundary |
| `pnpm test` | Unit tests (domain rules, guards, generated API descriptions), integration tests of the operations with row-level security, and contract tests for Open Factory Link — on an in-process PGlite database |
| `pnpm test:postgres:local` | The integration and contract tests on a real PostgreSQL started from local binaries in a temporary directory. It starts two independent clusters: the backup test restores into the second one and compares the data, the permissions in the catalogs (row-level security flags, policies, grants, functions) and what each sample user can see |
| `pnpm test:e2e` | Playwright project `flows`: eight flows against a production build with the sample-data profile — the server API loop, the offline outbox, the service worker's cache contents and the offline shell, the demo loop, a layout and accessibility sweep across viewports and themes (axe-core, WCAG 2 A/AA, serious and critical findings), a scheduled check with a measured value followed by a real backup and restore through the settings screen, a backup restored into a second, empty installation, and a latency probe. It starts two servers (the second one empty). Run `pnpm build` first |
| `pnpm test:visual` | Playwright project `visual`: pixel comparison of four demo screens in both themes. Baseline images are not committed yet; create them with `--update-snapshots` on the machine or CI image that will keep running the comparison |
| `pnpm smoke:compose` | A fresh Docker Compose installation from build to restart |
| `pnpm check:secrets`, `pnpm check:docs`, `pnpm check:licenses` | Secret scan, documentation links and language pairs, licence allow-list |
| `pnpm verify` | Typecheck, lint, tests, the three checks and a production build |
| `pnpm manifest` | Lists every file that will be published (the tree minus `.gitignore`), with size and SHA-256; works before the first commit |

**Verification status of this version (2026-12-07, authoring machine; the Vitest suite again on 2026-12-08).**

| Check | Result |
|---|---|
| Vitest on PGlite | 118 tests in 13 files pass (2026-12-08). 2 more tests make two real transactions overlap and run only on PostgreSQL |
| A copy that holds only the published files (`pnpm manifest`, 255 files on 2026-12-07) | Dependencies installed from the lockfile, then typecheck, lint, the 108 tests of that day, the three checks and the production build passed in that copy; started as in the README, it showed the first-run setup and the demo flow passed. So nothing the application needs is hidden by `.gitignore` |
| Photo responses | The route handler is tested with real sessions: `private, no-store` on the image, `404` for another team's zone and after deletion, `401` without a session, all refusals `no-store`. In the browser run a photo that had just been displayed was `404` right after its deletion, and the browser held no cached copy |
| The eight end-to-end flows, run through a Playwright browser driver against a production build with the sample-data profile (in-memory PGlite) | Passed: server API loop 42 checks, offline 11, service worker cache and offline shell 13, demo loop 17, layout and accessibility sweep 216 (27 screens × 2 themes × 4 checks), scheduled check and real restore 18, restore into an empty installation 19, latency probe within budget |
| Backup and restore | Round trip verified on PGlite only: in the integration tests (into a separate database, comparing data, catalog permissions and per-user visibility), through the settings screen in the restore flow (a photo deleted after the backup is served again), and between two installations following the backup guide: download on one, first-run setup and restore on an empty one, then the stored (re-encoded) photo bytes compared by SHA-256 and a user of another team refused. That last flow was run with the default file store (`GL_DATA_DIR/blobs`, files also compared on disk) and, separately, with `GL_BLOB_STORE=db`. **Not run on PostgreSQL**; the restore into a second cluster is part of `pnpm test:postgres:local` and of the CI job |
| Service worker | After an authenticated photo was displayed on a controlled page, the caches held only static assets and the `/app` shell, and no `/api/` entry. An offline reload was answered from the worker's cache; the app reported that the server was unreachable and showed no record; the checklist draft was displayed again after reconnecting |
| Demo network isolation | In the browser run of the flows every request went to the local server; the demo made no call to the server API and none to another host, and the page's `connect-src 'self'` policy blocked a deliberate request to another origin |
| Playwright CLI (`pnpm test:e2e`, `pnpm test:visual`) | **Not run** |
| Real PostgreSQL (`pnpm test:postgres:local`) | **Not run** |
| Docker Compose (`pnpm smoke:compose`) | **Not run** |

The three checks that were not run must be run on a normal machine or in CI ([`.github/workflows/ci.yml.reference`](../../.github/workflows/ci.yml.reference)) before relying on a deployment. Measured timings and how they were taken are in [Performance](../operations/performance.md).

## Decisions

| Record | Decision |
|---|---|
| [ADR 0001](../adr/0001-shared-ops-registry-and-demo-parity.md) | One operation registry shared by the server and the demo |
| [ADR 0002](../adr/0002-postgres-rls-and-roles.md) | Row-level security with a restricted application role |
| [ADR 0003](../adr/0003-inline-bilingual-strings.md) | Inline bilingual strings |
| [ADR 0004](../adr/0004-auth-sessions-csrf.md) | Built-in accounts, database sessions, double CSRF protection |
| [ADR 0005](../adr/0005-open-factory-link-integration.md) | Read-only integration through a shared contract |
| [ADR 0006](../adr/0006-offline-outbox-not-sync.md) | A small offline outbox, not offline sync |
| [ADR 0007](../adr/0007-photos-private-storage.md) | Photos re-encoded and stored privately |
| [ADR 0008](../adr/0008-v2-ai-iot-adapters.md) | AI and IoT as optional V2 adapters (design only) |

## Related documents

- [Database](database.md)
- [HTTP API](api.md)
- [Security model](security.md)
- [Performance](../operations/performance.md)
- [Design](../design/README.md)
- [Customization](../guide/customization.md)
