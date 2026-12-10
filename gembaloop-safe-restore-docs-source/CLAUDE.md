# CLAUDE.md

The working rules for this repository are in [AGENTS.md](AGENTS.md). Read it first; it applies to Claude as to any other coding agent.

The short version:

- **Business behaviour lives in `src/core/ops`** and runs through `runOp`. The server route and the in-browser `/demo` execute the same registry. Never put a rule into an API route or a screen.
- **`src/core` is runtime-neutral.** No `node:*`, `pg`, `sharp`, `next/*`, `react`, `@/server/*`, `@/client/*` imports there.
- **Migrations are forward-only.** New file + append to `MIGRATIONS`. Never edit an applied one. New tables need grants, forced RLS, policies `to gl_app`, and an entry in `BACKUP_TABLES`.
- **Strict Zod inputs, optimistic `version` on updates, `clientRequestId` on retryable creates.**
- **UI text is `t('日本語', 'English')`.** Status is never shown by colour alone.
- **No secrets, no real data, no invented facts.** Do not edit `contract/*`; regenerate generated files with `pnpm openapi`.
- **Docs change with the code**, in English and Japanese (`x.md` + `x.ja.md`).

Before saying a change is done:

```sh
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Run `pnpm openapi` first if an operation's name, roles or input changed, and `pnpm check:docs` if documentation changed. Say plainly which checks you ran and which you could not run.

Useful starting points: [architecture overview](docs/architecture/overview.md), [database](docs/architecture/database.md), [customization guide](docs/guide/customization.md), [decision records](docs/adr/README.md).
