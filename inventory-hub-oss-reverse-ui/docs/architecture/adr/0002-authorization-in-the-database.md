# ADR 0002 — Authorization enforced in the database

## Context

Permissions must hold even if an application developer forgets a check (IDOR, missing role check, wrong state).
Rules that live only in server code are lost the moment one code path forgets them, and a database client that bypasses
row level security for convenience turns the database into storage without a guard. RLS keyed on a "current user"
setting is only safe if no client can set that value itself.

## Decision

1. **No direct client access.** Browsers only reach the Next.js API; there is no public SQL/REST endpoint.
2. **Every request transaction runs as the restricted role `ih_app`** (`SET LOCAL ROLE`, see `src/server/db/context.ts`)
   which owns nothing, has `NOBYPASSRLS`, and only the grants listed in `db/migrations/0001_core.sql`.
3. **The caller's identity is derived by the database** from the raw session token placed in a transaction-local
   setting (`ih.session_token`). `ih_current_user_id()` / `ih_current_role()` hash it and look up a valid, unexpired,
   unrevoked session of an _active_ user. Disabling a user or revoking a session takes effect on the next statement.
   No client can execute SQL to set this value (browsers have no database access at all, see 1).
4. **Row Level Security on every table** with separate SELECT/INSERT/UPDATE policies (no `FOR ALL`, no DELETE grants).
5. **Triggers enforce business invariants** regardless of role: session state machine, locked/exported sessions,
   immutable columns (`created_by`, `origin`, …), worker-may-restore-only-own-deletes, last active admin, append-only audit.
6. Column privileges hide `app_users.password_hash` from direct `SELECT` by the app role (`my_password_hash()` returns
   only the caller's own). Note: the sign-in function `auth_lookup()` must return the stored hash for the login ID being
   checked, and `auth_create_session()` opens a session for the user ID it is given — see the trust boundary below.
7. Maintenance mode (used only by restore) can be entered only by a connection that is not in app context and whose login
   role owns the schema — a dedicated runtime login role can never use it.
8. Server code still checks roles first (`requireRole`) for clear error messages; the database is the backstop.

## Trust boundary (honest limits)

- If the runtime connects **as the schema owner** (simplest setup, embedded mode), a SQL-injection bug could `RESET ROLE`
  and bypass RLS. All queries are parameterised (no string-built SQL with user input) to prevent this, and the
  Docker setup uses a **separate runtime login role** that is only a member of `ih_app` (`db/docker-init/`,
  `db/roles/create-runtime-role.sql`). `pnpm doctor` warns when the runtime uses the owner.
- **What RLS protects against:** mistakes in application logic — a missing role check, a wrong ID in a query (IDOR),
  a write in the wrong state. Each request can only act as the user its session token belongs to.
- **What it does not protect against:** an attacker who can run arbitrary SQL **as the runtime role** (SQL injection,
  leaked runtime credentials, a compromised app server). Password hashing happens in Node.js, so the sign-in functions
  available to `ih_app` can read any user's password hash (`auth_lookup`) and create a session for any user ID
  (`auth_create_session`). Such an attacker can therefore act as any user, including an admin — treat runtime
  credentials like admin credentials. The triggers (state machine, exported = frozen, append-only hash-chained audit)
  still apply to such writes.
- Functions pin `search_path = ih, pg_catalog, pg_temp`, so temporary tables cannot shadow real ones inside them, and no
  function is executable by `PUBLIC` (migration 0002, checked by tests).
- Session tokens are bearer secrets (HttpOnly, SameSite=Lax cookie). Whoever steals a cookie acts as that user.

## Consequences

Tests in `tests/db/rls-and-rules.test.ts` exercise every rule directly against the database as each role.
