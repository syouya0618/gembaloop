# AGENTS.md — rules for AI coding assistants (Claude, Codex, Copilot, …)

Read this file first. Then read `docs/architecture/README.md` and the ADRs relevant to your task.

## Project in one paragraph

Next.js 16 (App Router) + TypeScript strict. Business rules live in `src/domain` (pure TS, shared with the browser demo),
server operations in `src/server/services`, PostgreSQL schema/RLS/triggers in `db/migrations`. Every web request runs as the
restricted database role `ih_app`; the database enforces permissions and state rules a second time. Two drivers: `pg`
(PostgreSQL server) and PGlite (embedded/tests). UI text lives in `src/i18n/{ja,en}.ts`; styles in `src/app/globals.css`.

## Commands (all must pass before you report completion)

```bash
pnpm typecheck      # tsc --noEmit
pnpm lint           # biome check (no unused code, no raw HTML insertion, React hook rules)
pnpm test           # unit + db (PGlite) + pgwire (pg driver over wire protocol)
pnpm build          # production build
pnpm test:e2e       # Playwright, when you changed UI or API behaviour
pnpm test:pages     # static GitHub Pages demo (static-demo/), when you changed UI
pnpm check:secrets && pnpm check:docs && pnpm check:licenses
```

## Hard rules

- **Never** edit an applied migration (`db/migrations/0001_*.sql`, …). Add `0002_<name>.sql` instead and add tests in `tests/db/`.
- Every new migration ends with `REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ih FROM PUBLIC;` and pins
  `SET search_path = ih, pg_catalog, pg_temp` on every function it creates (tests in `tests/db/rls-and-rules.test.ts` fail otherwise).
- **Never** weaken RLS, grants, triggers or `src/domain/permissions.ts` without an ADR and tests for every role.
- Every SQL statement is parameterised (`$1`). No string-built SQL with user input. Table names only from constant maps.
- Validate all API input with zod objects from `src/domain/validation.ts` (`strictObject`, unknown keys rejected).
- Mutations use `expectedVersion` (optimistic concurrency); creates use `clientRequestId`. Never silently overwrite.
- Keep `quantity` semantics: `null` = not counted, `0` = counted zero.
- Do not add runtime dependencies without need; no external network calls from the browser (CSP `connect-src 'self'`).
- No `dangerouslySetInnerHTML`, no `any`, no `@ts-ignore`. Prefer small, readable functions with comments for "why".
- UI text goes through `t("section.key")` with entries in **both** `ja.ts` and `en.ts`.
- Colours only via CSS variables; run `pnpm test:unit` (contrast check) after changing them.
- Do not create, print or commit `.env*` files, connection strings with real passwords, backups or `data/`.
- Do not delete or skip failing tests to make a run green. If something cannot be verified, say so explicitly.
- Do not deploy, publish, push or call paid/external services unless the human explicitly asks.
- A feature or UI change updates the browser demo in the same change: `src/client/demo/demo-port.ts`, `seed.ts`
  (fictional data only), `capabilities.ts` (every `DataPort` operation is `"demo"` or `"server-only"`), the demo guide,
  and the README walkthrough (`pnpm gen:demo-flow`) when the main path changes. The demo never calls `/api` or any other
  server; storage stays in the visitor's browser. The static GitHub Pages build (`static-demo/`) bundles the same
  screens: shared UI may use only `next/link` and `next/navigation` from Next.js, never server code, and must work under
  a base path (use `base` from `useApp()`, not a literal `/demo`). See CONTRIBUTING.md ("Keep the demo in step").

## Where things are

| Task                    | Files                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| New API endpoint        | `src/app/api/v1/**/route.ts` (thin) → `src/server/services/*.ts` → SQL                                                  |
| New screen / UI change  | `src/components/app/*.tsx`, both `DataPort` implementations (`src/client/http-port.ts`, `src/client/demo/demo-port.ts`) |
| Permissions             | `src/domain/permissions.ts` + RLS/trigger migration + `tests/db/rls-and-rules.test.ts`                                  |
| Export / import formats | `src/domain/export.ts`, `src/domain/import.ts`, docs/architecture/export-format.md                                      |
| Operator commands       | `scripts/*.ts` (run directly by Node.js; use relative imports with `.ts` extensions)                                    |
| Static Pages demo       | `static-demo/` (Vite entry, `next/link` and `next/navigation` stand-ins), `tests/pages/`, `scripts/serve-pages.ts`      |

## Reporting

State what you changed, which commands you ran and their results, and anything not verified.
