# CLAUDE.md

Claude Code: follow [AGENTS.md](AGENTS.md) — it is the single source of rules for AI assistants in this repository.
This file only adds Claude-specific hints and must never contradict AGENTS.md.

- Start with `AGENTS.md`, `docs/architecture/README.md`, then the relevant ADR in `docs/architecture/adr/`.
- Prefer `pnpm test:db` for fast feedback on database rules (in-process PostgreSQL, no Docker needed).
- For UI work, check both themes and a 430 px wide viewport; screenshots in `docs/verification/screenshots/` show the
  approved look.
- Ask the human before anything irreversible or external (deploy, publish, push, deleting data, paid services).
