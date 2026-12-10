# Contributing

Thank you for helping. This page explains how to set up, what the rules are, and what to run before you propose a change. If you work with an AI coding assistant, point it at [AGENTS.md](AGENTS.md).

## Set up

Requirements: Node.js 22.12 or newer, and Corepack (`corepack enable`) so that the pinned pnpm version is used. PostgreSQL and Docker are optional for development.

```sh
pnpm install
pnpm dev
```

`pnpm dev` uses an embedded database under `./data/pglite`; no PostgreSQL is needed. Open `http://localhost:3000/demo` for the in-browser demo, or start with `GL_SEED_SAMPLE=1 pnpm dev` to get sample data and sample logins on an empty development database.

Read the [architecture overview](docs/architecture/overview.md) before changing code.

## Rules

1. **Behaviour goes through the operation registry.** Add or change business behaviour in `src/core/ops`, never in an API route or a screen. This is what keeps `/demo` equivalent to the real application.
2. **`src/core` stays runtime-neutral.** No imports of `node:*`, `pg`, `sharp`, `next/*`, `react`, `@/server/*` or `@/client/*`. Lint and a unit test enforce this.
3. **Migrations are forward-only and immutable.** Add a new file and append it to `MIGRATIONS`. Never edit an applied migration. New tables need grants, forced row-level security and policies, and an entry in the backup table list.
4. **Authorise three times.** Operation `roles`, business rules in the handler, and row-level security. Do not rely on the UI hiding a button.
5. **Strict inputs.** Every operation input is a `z.strictObject`. Updates use the optimistic `version`; retryable creates accept a `clientRequestId`.
6. **Two languages.** UI text is `t('日本語', 'English')`. Guides under `docs/` exist as `x.md` and `x.ja.md` with the same facts.
7. **Never colour alone.** A status needs text and an icon or glyph.
8. **Be honest in the UI and the docs.** No feature that is not implemented, no success message before the server confirmed, no "offline sync", no invented numbers or URLs.
9. **No secrets and no real data.** Sample data is synthetic. Do not add real names, companies, addresses, tokens or internal URLs to code, tests, fixtures or documentation.
10. **Do not change `contract/*` unilaterally.** Those files are shared with the Inventory Hub project and are checksummed. A contract change needs both sides.

## Before you propose a change

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm check:secrets
pnpm check:docs
pnpm check:licenses
pnpm build
```

`pnpm verify` runs all of these in order.

| If you changed… | Also run |
|---|---|
| An operation's name, roles or input | `pnpm openapi` (regenerates `docs/api/operations.json`; `pnpm test` fails when it is stale) |
| The contract schemas | `pnpm openapi` (regenerates `contract/openapi.open-factory-link.json`) |
| Dependencies | `pnpm check:licenses --write`, and review the licence of anything new |
| SQL, migrations or row-level security | `pnpm test:postgres:local` (needs local PostgreSQL 15+ binaries) |
| Screens or flows | `pnpm build && pnpm test:e2e` (needs `pnpm exec playwright install chromium` once) |
| Visual design | `pnpm test:visual`. Baseline images are not committed yet: create them with `pnpm test:visual --update-snapshots` on the machine or CI image that will keep running the comparison, review them, and update them deliberately afterwards |
| Docker files | `pnpm smoke:compose` (needs Docker) |
| Which files are published (`.gitignore`, a new asset, a new top-level folder) | `pnpm manifest` (lists every file that will be published, with size and SHA-256, without needing a git repository). Review the list; after `git add -A`, `git ls-files` must show the same paths |

Notes:

- Images and other assets go into the repository only when their origin and the right to publish them under the MIT licence are known. Material whose origin is unconfirmed stays in the git-ignored `.private/` folder; `pnpm check:docs` fails if a withheld image reappears.
- `pnpm check:secrets` never opens a local `.env` file (the Compose instructions create one). It only fails if `.gitignore` stopped ignoring `.env` / `.env.*`.
- Do not delete or skip a test to make a change pass. Fix the cause.
- Add a test with every behaviour change: a unit test for a rule in `src/core/domain`, an integration test for an operation (see `tests/helpers/harness.ts`), including the case that must be **refused**.

## Tests at a glance

| Directory | Contents |
|---|---|
| `tests/unit` | Domain rules, security guards, structural checks (demo parity, bilingual strings, generated API descriptions) |
| `tests/integration` | Operations against a database with row-level security: permissions, the inspection-to-improvement loop, scheduling, backup, authentication |
| `tests/contract` | Open Factory Link v1 provider and consumer against the shared fixtures |
| `tests/e2e` | Playwright flows against a production build with the sample-data profile |

Integration and contract tests use an in-process PGlite database by default and a real PostgreSQL when `GL_TEST_DATABASE_URL` is set.

## Documentation

- Change the documentation in the same change as the behaviour it describes, in both languages.
- State only what the code does. If something is not implemented or not verified, say so.
- Use relative links to files that exist. `pnpm check:docs` checks links, language pairs and the contract checksums.
- Record a significant design decision as a new file in `docs/adr/`; do not rewrite an accepted record.

## Licence of contributions

The project is licensed under the [MIT License](LICENSE). By contributing you agree that your contribution is licensed under the same terms, and you confirm that you have the right to submit it. Do not copy code from sources whose licence you have not checked.

## Security issues

Do not report vulnerabilities in public issues. See [SECURITY.md](SECURITY.md).
