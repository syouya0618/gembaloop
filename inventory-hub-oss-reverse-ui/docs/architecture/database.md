# Database

Source of truth: [`db/migrations/0001_core.sql`](../../db/migrations/0001_core.sql) (heavily commented) and
[`db/migrations/0002_hardening.sql`](../../db/migrations/0002_hardening.sql).
All objects live in schema `ih`; the migration bookkeeping table is `ih_meta.schema_migrations` (version + SHA-256; the
runner refuses to start if an applied migration file was edited).

## Entities

```
workspace (1 row)            setup_state (1 row)           login_attempts
app_users ─┬─< auth_sessions                              invitations >── app_users (created_by / accepted_user_id)
           ├─< password_resets
categories ┐
locations  ├─< items (default category/location)          audit_events (append-only, hash chain; no FKs on purpose)
units      ┘
count_sessions ─┬─ session_revisions (1:1, polling counter)
                ├─< count_lines (item_id → items, nullable for free entries)
                ├─< duplicate_reviews (session, sku_key, signature)
                ├─< export_records (immutable JSON snapshot + SHA-256; max one "final")
                └─< import_jobs
```

Key columns:

- `count_lines.quantity` `integer NULL` — NULL = not counted, 0 = counted zero (ADR 0009).
- `count_lines.sku_key` = `upper(btrim(normalize(sku, NFKC)))` set by trigger (same rule as `src/domain/sku.ts`).
- `count_lines.origin` `planned | manual | import` — planned/import lines form the completion-rate basis.
- `count_lines.client_request_id` unique per session → idempotent creates.
- `version integer` on all mutable rows → optimistic concurrency.
- Soft delete: `deleted_at` + `deleted_by` (both or neither, CHECK constraint).

## Roles and privileges

| Role                                       | Purpose                                                      |
| ------------------------------------------ | ------------------------------------------------------------ |
| owner (migration user)                     | Owns schema `ih`; runs migrations, backup/restore, CLI tools |
| `ih_app` (NOLOGIN, NOBYPASSRLS)            | Every web request runs as this role (`SET LOCAL ROLE`)       |
| runtime login role (optional, recommended) | e.g. `inventory_runtime`: LOGIN, member of `ih_app` only     |

`ih_app` has SELECT/INSERT/UPDATE on business tables (no DELETE anywhere), SELECT on `audit_events` (admins via RLS),
no access to `auth_sessions`, `login_attempts`, `setup_state`, and no direct SELECT on `app_users.password_hash`
(the sign-in function `auth_lookup()` does return the hash of the login ID being checked — see ADR 0002, trust boundary).
No function is executable by PUBLIC (migration 0002 revokes it; a test fails if a later migration forgets); each grant to
`ih_app` is explicit. All functions pin `search_path = ih, pg_catalog, pg_temp`.

Migrations: `0001_core.sql` (schema, RLS, triggers) and `0002_hardening.sql` (pg_temp in search paths, PUBLIC execute
revoked, last-admin lock, links of former admins revoked, session row lock for line/review writes vs. close/export).
**Every new migration must end with `REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ih FROM PUBLIC;`.**

## Row Level Security matrix (role from `ih_current_role()`)

| Table                               | SELECT                          | INSERT                | UPDATE                                                 |
| ----------------------------------- | ------------------------------- | --------------------- | ------------------------------------------------------ |
| workspace                           | signed in                       | —                     | admin                                                  |
| app_users                           | self, admin                     | (functions)           | self (name/locale/theme/password), admin (role/status) |
| invitations, password_resets        | admin                           | admin                 | admin                                                  |
| categories, locations, units, items | signed in                       | admin                 | admin                                                  |
| count_sessions                      | signed in (deleted: admin only) | admin                 | admin                                                  |
| count_lines                         | signed in, session visible      | admin, worker         | admin, worker (+ triggers)                             |
| duplicate_reviews                   | signed in                       | admin, worker         | admin, worker (+ triggers)                             |
| export_records                      | final: signed in; draft: admin  | admin                 | — (immutable)                                          |
| import_jobs                         | admin                           | admin                 | —                                                      |
| audit_events                        | admin                           | via `ih_audit()` only | — (blocked)                                            |

## Triggers (invariants independent of role)

- `count_sessions_guard`: state machine (active⇄closed, closed→exported only with a final export), exported sessions frozen,
  deleted sessions changeable only by restore within `workspace.retention_days`, immutable creator/created_at.
- `count_lines_guard`: no new lines unless session active; closed → admin only; exported → nobody; restore by worker only of
  own deletions; no edits to deleted lines; immutable `session_id/created_by/origin/client_request_id`; maintains
  `sku_key`, `counted_by/at`, `updated_by/at`, `version`.
- `app_users_guard`: non-admins cannot change role/status; admins cannot demote/disable themselves; at least one active admin.
- `export_records_guard`: final export only from closed sessions; no UPDATE; DELETE only when the parent session is purged.
- `audit_events_*`: chain computation on insert; UPDATE/DELETE/TRUNCATE blocked.
- revision bump triggers for polling.

## Indexes

Partial indexes for live lines by `(session_id, sku_key)` and `(session_id, updated_at)`, deleted lines, unique
`(session_id, client_request_id)`, unique `items.sku_key`, case-insensitive unique master names, audit by time/session.
The count list query is paginated (50 rows) with `count(*) OVER ()`; search uses `LIKE` on `sku_key`/`name` — adequate for
thousands of lines per session. For very large catalogues consider `pg_trgm` (docs/customization).
