# ADR 0002 — PostgreSQL row-level security with a restricted application role

> **日本語要約:** 認可はアプリのコードだけに頼らず、PostgreSQL の行レベルセキュリティ（RLS）でも強制します。リクエストは必ず権限を絞ったロール `gl_app`（ログイン不可・DDL 不可・RLS 強制）で実行し、呼び出し元の ID とロールをトランザクション内の設定として渡します。マイグレーションと復元だけがオーナー接続を使います。オーナーはスーパーユーザーか `BYPASSRLS` を持つ必要があります（`SECURITY DEFINER` 関数がオーナーとして表を読むため）。

- Status: Accepted
- Scope: `src/core/schema/001_init.ts`, `src/core/db.ts`, `src/server/pg-db.ts`, `src/core/pglite-db.ts`, `docker/initdb/01-roles.sh`

## Context

Access depends on role (admin, leader, worker, viewer) and on zone/team scoping. A single forgotten `WHERE` clause in application code would leak another team's records. The kit also requires a least-privilege database role and audit records that the application cannot rewrite.

## Decision

1. **Two database identities.** An *owner* connection runs migrations, backup export and restore. Requests use a login role (`gemba_app`) that has no privileges of its own and must switch to `gl_app`.
2. **`gl_app` is NOLOGIN and minimal.** It gets `USAGE` on schema `gl`, DML on tables and `EXECUTE` on functions. No DDL, no `TRUNCATE`. `UPDATE` and `DELETE` are revoked on audit and history tables, making them append-only at the grant level.
3. **Every request transaction starts with `SET LOCAL ROLE gl_app`**, even when the deployment supplies one powerful connection URL.
4. **Context through transaction-local settings.** `gl.user_id` and `gl.role` are set with `set_config(..., true)` at the start of each transaction. Because they are transaction-local, a pooled connection cannot leak one user's context into the next request.
5. **RLS is enabled and forced on every table**, and every policy is granted `TO gl_app`. A table without a policy is unreadable.
6. **Special contexts are roles too.** `system` (server-internal work), `kiosk` (signage) and `integration` (provider API) are values of `gl.role` with their own, narrower policies.
7. **Six `SECURITY DEFINER` helpers** (`gl.can_zone`, `gl.has_external_ref`, `gl.notify`, `gl.next_improvement_seq`, `gl.revoke_user_tokens`, `gl.purge_expired_pairing_codes`) run as the owner where a policy would otherwise recurse, where members must not read each other's rows, where a value must be computed over rows the caller may not see, or where an administrator must delete rows they are not allowed to read. Each pins `search_path`; `EXECUTE` is revoked from `PUBLIC`.
8. The operations layer still checks roles and ownership first. RLS is defence in depth, not a substitute.

## Consequences

- A missing check in an operation results in "not found" or "forbidden" from the database instead of a data leak.
- The same policies run in PGlite, so tests and the demo exercise them.
- The owner role must be a superuser or have `BYPASSRLS`. With forced RLS and policies granted only to `gl_app`, an owner that cannot bypass RLS would see no rows inside the `SECURITY DEFINER` helpers; zone restrictions would then not be evaluated correctly. The server therefore checks the migration role at start-up and refuses to run when it is neither. The Docker Compose stack satisfies the requirement; managed databases that do not offer such a role are not supported.
- The signage (`kiosk`) and provider (`integration`) contexts have no policy on free-text and history tables (checklist answers and revisions, task and improvement histories), so a mistake in the code that serves them cannot expose that data.
- Policies add subqueries to many statements. This is acceptable for the target size (a small site).
- Backup and restore need the owner connection, because the application role can neither read credentials nor truncate tables.
- Schema changes must add grants and policies for every new table (see [Database](../architecture/database.md#migrations)).

## Alternatives considered

- **Authorisation in application code only.** Rejected: one mistake leaks data, and audit rows could be rewritten by a bug.
- **One database role per application role.** Rejected: more roles to provision, and zone/team scoping needs per-user context anyway.
- **A managed backend-as-a-service with its own auth and RLS.** Rejected: the product must run on an existing PC or NAS with no required cloud service.
