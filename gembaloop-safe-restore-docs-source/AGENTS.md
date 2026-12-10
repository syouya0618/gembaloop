# Rules for AI coding agents

Working rules for any AI coding agent in this repository. Human contributors: see [CONTRIBUTING.md](CONTRIBUTING.md).

GembaLoop is a self-hosted 5S / daily work / inspection / corrective action / kaizen application: Next.js (App Router), React, TypeScript strict, Tailwind CSS, PostgreSQL with row-level security, Zod, Vitest, Playwright. Read [docs/architecture/overview.md](docs/architecture/overview.md) before a non-trivial change.

## Layer boundaries

| Path | What belongs there | Must not |
|---|---|---|
| `src/core/domain` | Pure rules (dates, recurrence, state machine, checklist evaluation) | Touch the database or the environment |
| `src/core/ops` | Every business operation | Import `node:*`, `pg`, `sharp`, `next/*`, `react`, `@/server/*`, `@/client/*` |
| `src/core/schema` | Migrations | Be edited after being applied |
| `src/server`, `src/app/api` | Transport and environment: sessions, CSRF, rate limits, files, images, outbound HTTP | Contain business rules |
| `src/client` | Screens, shell, UI components, ports | Call `fetch` from a screen, or import a port implementation or `@/server/*` in a screen |

`src/core` runs on the server **and** in the browser (the `/demo` route). Keep it runtime-neutral.

## Non-negotiable rules

1. **Every new behaviour goes through the operation registry** (`src/core/ops`, executed by `runOp`). Screens call `port.call('name', input)` / `useOp('name', input)`. That is the only reason `/demo` stays equivalent to the real app. Do not add business logic to an API route or a screen.
2. **Migrations are forward-only.** Add `src/core/schema/NNN_name.ts` and append it to `MIGRATIONS` in `src/core/schema/migrate.ts`. Never edit `001_init.ts` or any applied migration (start-up fails on a checksum mismatch).
3. **Follow the conventions of `001_init.ts` for new tables:** schema `gl`; grant DML to `gl_app`; `enable` + `force row level security`; explicit policies `to gl_app` built from `gl.is_member()`, `gl.can_write()`, `gl.is_staff()`, `gl.is_admin()`, `gl.can_zone(...)`; revoke `update, delete` for append-only history; pin `search_path` on every function and revoke `execute` from `public`. Add new tables to `BACKUP_TABLES` in `src/core/backup.ts`.
4. **Authorise in the operation as well as in RLS.** Set the operation's `roles`, check ownership in the handler, and let RLS be the second line.
5. **Inputs are `z.strictObject`.** Reuse the atoms in `src/core/ops/kit.ts` (`zId`, `zVersion`, `zDay`, `zText`, `zName`, `zRequestId`, `zPage`).
6. **Concurrency and idempotency.** Updates go through `occUpdate` with the caller's `version`. Creates that a client may retry accept a `clientRequestId` and return the existing row on repeat.
7. **SQL is parameterised.** No string interpolation of user input. JSON parameters are bound as text and cast (`$n::text::jsonb`) so both database drivers agree. Side effects that cannot be rolled back run after commit: delete stored files with `deleteBlob` from `src/core/ops/kit.ts`, never by calling the blob store directly.
8. **Bilingual inline strings.** UI text is `t('日本語', 'English')`; shared labels are pairs in `src/client/labels.ts`. Never add text in one language only.
9. **Status is never colour alone.** Add text and an icon or glyph. Keep `.btn` sizes; do not shrink primary touch targets.
10. **Honest states.** Use `QueryView` for reads and `useAction` for writes. No success message before confirmation; unanswered is never OK; a zero denominator is "n/a".
11. **No secrets, no real data.** Sample data stays synthetic. No real people, companies, internal URLs, tokens or keys in code, tests, fixtures, logs or docs. Never read or print `.env` files.
12. **Do not touch `contract/*` unilaterally.** `contract/open-factory-link-v1.md` and `contract/fixtures.json` are shared verbatim with another project and checksummed. Generated files (`contract/openapi.open-factory-link.json`, `docs/api/operations.json`) are regenerated with `pnpm openapi`, never edited by hand.
13. **Do not pretend.** No UI for features that do not exist (AI, IoT, push notifications). No "offline sync" wording. No invented URLs, numbers or test results in documentation.
14. **Docs move with the code.** Guides under `docs/` exist as `x.md` and `x.ja.md` with the same facts; update both. `docs/adr/` and `docs/design/` are single files.

## Commands to run before claiming a change is done

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Also, when relevant:

| Change | Command |
|---|---|
| Operation name, roles or input; contract schemas | `pnpm openapi` (before `pnpm test`) |
| Documentation | `pnpm check:docs` |
| Dependencies | `pnpm check:licenses --write` |
| SQL, migrations, RLS | `pnpm test:postgres:local` |
| Screens and flows | `pnpm build && pnpm test:e2e` |
| Everything | `pnpm verify` |

Report honestly: which commands you ran, their result, and which you could not run. A check that could not be executed is "not run", not "passed". Never delete, skip or weaken a test to make it pass.

## Where things are

| Need | Look at |
|---|---|
| The operation registry and `runOp` | `src/core/ops/index.ts`, `src/core/ops/kit.ts` |
| Roles, state machine, checklist evaluation | `src/core/domain/rules.ts` |
| Schema, grants, policies | `src/core/schema/001_init.ts` |
| Environment variables | `src/server/config.ts`, `docs/guide/configuration.md` |
| Auth, sessions, CSRF | `src/server/auth.ts`, `src/server/http.ts` |
| The two ports | `src/client/http-port.ts`, `src/client/demo-port.ts` |
| Routes and screens | `src/client/screens/index.tsx`, `docs/design/screens.md` |
| UI components and states | `src/client/ui.tsx`, `docs/design/components.md`, `docs/design/states.md` |
| Test harness | `tests/helpers/harness.ts` |
| Decisions and their reasons | `docs/adr/` |

## Things that look tempting and are wrong

- Fixing a permission problem by widening an RLS policy or adding a `SECURITY DEFINER` function without a narrow reason.
- Calling the database or `fetch` directly from a screen "just for this one case".
- Editing `001_init.ts` because "nobody has deployed yet".
- Using `new Date('YYYY-MM-DD')` for calendar days; use the helpers in `src/core/domain/dates.ts`.
- Caching API responses in the service worker.
- Adding a dependency for something small. Every production dependency must pass the licence check.
