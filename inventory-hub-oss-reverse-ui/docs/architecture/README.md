# Architecture

```
Browser (Next.js React UI) ──JSON over HTTPS──▶ Next.js route handlers (/api/v1/*)
   │  demo mode: DemoPort (localStorage, no network)        │  zod validation, CSRF/origin check, role checks
   │                                                        ▼
   │                                  services (src/server/services/*)  ── one transaction per request
   │                                                        │  SET LOCAL ROLE ih_app + session token
   ▼                                                        ▼
PWA shell (sw.js caches static assets only)      PostgreSQL schema "ih"  (RLS + triggers + audit chain)
                                                 driver: pg (server) or PGlite (embedded)
```

## Code map

| Path                   | Contents                                                                                                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/domain/`          | Pure TypeScript shared by server, browser demo and tests: types, validation (zod), permissions matrix, statistics, duplicate grouping, CSV reader, import planner, export snapshot/CSV/JSON, SKU normalisation |
| `src/server/db/`       | Database interface, PostgreSQL (`pg`) and PGlite drivers, migration runner, request context (`inRequest`, `asOwner`)                                                                                           |
| `src/server/services/` | Business operations (sessions, lines, duplicates, exports, imports, masters, users, auth, setup, backup, audit)                                                                                                |
| `src/server/http.ts`   | Route wrapper: request id, CSRF/origin + content-type check, body size limit, auth, error mapping, access-denied audit                                                                                         |
| `src/app/api/v1/`      | Thin route files (see [api.md](api.md))                                                                                                                                                                        |
| `src/app/`             | Pages: `/` router, `/welcome`, `/login`, `/setup`, `/invite`, `/reset`, `/app/*` (shared mode), `/demo/*`                                                                                                      |
| `src/components/app/`  | Screens (dashboard, count, entry dialog, scanner, sessions, duplicates, masters, import, settings, users, audit, help)                                                                                         |
| `src/client/`          | API client, `DataPort` interface + HTTP and demo implementations, barcode reader, hooks                                                                                                                        |
| `src/i18n/`            | Japanese and English UI text (identical keys enforced by TypeScript and a test)                                                                                                                                |
| `db/migrations/`       | SQL migrations (schema, RLS, triggers, functions) — never edit an applied file                                                                                                                                 |
| `scripts/`             | Operator CLI (migrate, backup, restore, doctor, setup code, reset link, purge) and repository checks                                                                                                           |
| `tests/`               | `unit`, `db` (PGlite), `pgwire` (pg driver over wire protocol), `postgres` (CI server), `e2e` (Playwright)                                                                                                     |

## Request lifecycle (shared mode)

1. `src/proxy.ts` adds security headers and a per-request CSP nonce.
2. `route()` checks `Origin` and `Content-Type` for writes, reads the session cookie, parses JSON (size-limited).
3. One database transaction: `SET LOCAL search_path, role ih_app, ih.session_token, ih.request_id`.
4. `loadMe()` resolves the user **through the database** (expired/revoked/disabled → anonymous → 401).
5. The service validates input with zod (`src/domain/validation.ts`), checks the role, runs parameterised SQL.
   RLS and triggers enforce the same rules again; violations become stable error codes (`src/server/errors.ts`).
6. Every change writes an audit event inside the same transaction. Commit or roll back as one unit.

More: [database.md](database.md) · [security.md](security.md) · [api.md](api.md) · [export-format.md](export-format.md) ·
[ADRs](adr/README.md)
