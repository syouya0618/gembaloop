# Contributing

Thank you for helping! Issues and pull requests are welcome in Japanese or English.

## Setup

```bash
corepack enable
pnpm install
pnpm dev          # http://localhost:3000/demo (no database needed; `pnpm build && pnpm start` is the verified path)
```
For shared mode locally: `cp env.example .env.local` (embedded database) and restart.

## Before opening a pull request

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm test:e2e            # if you touched UI or API behaviour (E2E_BROWSER_CHANNEL=chrome uses your installed Chrome)
pnpm test:pages          # if you touched UI: the static GitHub Pages demo, tested under the repository path
pnpm check:secrets && pnpm check:docs
```

If you changed SQL, locking or the Docker setup, also run (each creates a throwaway environment and removes it again):

```bash
pnpm test:postgres:local # the suite on a real PostgreSQL server (needs initdb, pg_ctl, psql on PATH)
pnpm smoke:compose       # build and start the Compose stack in a separate project, check restart persistence
```

- Add or update tests: domain logic → `tests/unit`, database rules → `tests/db`, user flows → `tests/e2e`.
- Database changes: new migration file only; never edit applied ones.
- New UI text: add keys to both `src/i18n/ja.ts` and `src/i18n/en.ts`.
- Keep the design system: CSS variables in `src/app/globals.css`; check dark/light and phone width.
- Update docs when behaviour changes (`pnpm check:docs` catches broken links and unknown commands).
- Use fictional data only in fixtures, screenshots and examples.

## Keep the demo in step (required)

The browser demo (`/demo`) is how most people first meet the app, so a change to a feature or to the UI updates it in
the **same** pull request:

- the demo data port `src/client/demo/demo-port.ts` (same rules as the server; reuse `src/domain`), its fictional sample
  data `seed.ts`, and the classification in `capabilities.ts` — `pnpm typecheck` fails until a new `DataPort`
  operation is marked `"demo"` or `"server-only"`, and a unit test checks that the demo refuses exactly the server-only
  ones;
- the demo guide (`src/components/app/demo-guide.tsx`) when the main path (scan → quantity → duplicate check → close
  and final CSV) changes, and the README walkthrough: edit `scripts/gen-demo-flow.ts`, run `pnpm gen:demo-flow`;
- the README screenshots (`docs/images/readme/`) when the screens they show change: retake them as described in
  [docs/images/readme](docs/images/readme/README.md);
- `tests/e2e/demo-and-ui.spec.ts`, which walks that path in CI and fails if any request leaves the browser;
- `tests/pages/static-demo.spec.ts`, which walks the same path in the static GitHub Pages build (`static-demo/`, same
  screens and demo data port). `pnpm build:pages` fails if a screen starts using a Next.js module other than
  `next/link` and `next/navigation` (the two with stand-ins) or server code. The CI job "Static demo for GitHub Pages"
  runs on every push and pull request; only `main` is deployed, after every job passed.

The pull request template has a Demo section: tick "The demo is updated" or "Not applicable — reason: …". The CI job
"Pull request checks" fails until exactly one is ticked (and a reason is given for "Not applicable").

## Commit messages

Short imperative summary (`Add lot field to CSV export`), details in the body if needed.

## Code of conduct

Be respectful and constructive. Harassment is not tolerated.

## License of contributions

By contributing you agree that your contribution is licensed under the project's license (MIT, see LICENSE).
