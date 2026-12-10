# ADR 0003 — Embedded PGlite driver

## Context

Small teams want to start without installing a database server. Tests need a real PostgreSQL engine without Docker.

## Decision

`DATABASE_URL=pglite:<directory>` runs PostgreSQL compiled to WebAssembly ([PGlite](https://pglite.dev)) inside the
Node.js process with data persisted in that directory. The same SQL, migrations, RLS and triggers run on PGlite and
on PostgreSQL servers. A lock file prevents two processes from opening the same directory.

## Consequences

- Pro: "Node.js only" installation; tests (`pnpm test`) run a real PostgreSQL engine in-process.
- Pro: `tests/pgwire` also runs the full workflow through the production `pg` driver over the PostgreSQL wire protocol.
- Con: One process, queries are serialised: fine for a small team, not for many concurrent users.
- Con: PGlite (currently based on a newer PostgreSQL major) is not a byte-for-byte match for a server; CI therefore also
  runs the workflow against PostgreSQL 17 (`tests/postgres`).
- Con: Backups use the app's logical JSON backup (`pnpm db:backup`), not `pg_dump`; the server must be stopped for CLI
  backups (or use _Settings → Data & backup_).
- PGlite is a younger project than PostgreSQL; for important data prefer a PostgreSQL server (Docker or managed).
