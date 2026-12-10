# Database

[日本語](database.ja.md)

GembaLoop stores everything in one PostgreSQL schema named `gl`. The whole schema — tables, roles, grants, row-level security (RLS) policies and triggers — is defined in a single migration, [`src/core/schema/001_init.ts`](../../src/core/schema/001_init.ts). This page summarises it; the migration is the source of truth.

The same migration runs on PostgreSQL (production), on PGlite in automated tests, and on PGlite inside the browser for `/demo`.

## Entity-relationship diagram

Main tables and their foreign-key relationships. The single-row `org` table and the housekeeping tables (`sessions`, `credentials`, `auth_tokens`, `rate_limits`, `blobs`, `audit_log`, `notifications`, `kiosk_devices`, `api_tokens`) are described in the table list below.

```mermaid
erDiagram
  users ||--o{ team_members : "belongs to"
  teams ||--o{ team_members : "has"
  teams ||--o{ zone_teams : "may access"
  zones ||--o{ zone_teams : "restricted to"
  floor_maps ||--o{ zones : "places (shape)"
  zones ||--o{ zones : "parent_id"

  templates ||--o{ template_versions : "published as"
  templates ||--o{ task_defs : "checklist for"
  zones ||--o{ task_defs : "where"
  task_defs ||--o{ occurrences : "materialised as"
  occurrences ||--o{ occurrence_assignees : "rota"
  users ||--o{ occurrence_assignees : "assigned"
  occurrences ||--o{ occurrence_events : "history"
  occurrences }o--o| inspections : "recorded by"

  template_versions ||--o{ inspections : "version fixed at start"
  zones ||--o{ inspections : "where"
  inspections ||--o{ inspection_answers : "one per item"
  inspections ||--o{ inspection_revisions : "corrections"

  inspections ||--o{ improvements : "source (NG item)"
  zones ||--o{ improvements : "where"
  users ||--o{ improvements : "assignee / reporter"
  improvements ||--o{ improvements : "recurrence_of"
  improvements ||--o{ improvement_events : "history"
  improvements ||--o{ improvement_refs : "external reference"

  zones ||--o{ zone_links : "linked storage location"
  zones ||--o{ attachments : "visibility scope"
  zones ||--o{ reviews : "plan / retrospective"
  connections ||--o{ remote_cache : "cached peer data"
```

`attachments` point at their owner through `owner_type` (`inspection`, `improvement` or `map`) plus `owner_id`; this is not a foreign key. `zone_links` and `improvement_refs` hold opaque identifiers of the connected Inventory Hub instance (`instance_id`, `location_id`, `item_id`, `snapshot_id`, `line_id`), not foreign keys.

## Tables

There are 34 tables in schema `gl`, plus `public.gl_migrations`.

### Organisation and people

| Table | Purpose | Notes |
|---|---|---|
| `org` | The single organisation row: name, `instance_id`, time zone, default locale, sign-up switch, reviewer separation, closed weekdays, signage name switch, setup timestamp | Primary key is the constant `true`; the application role cannot insert or delete rows |
| `users` | Accounts: login (unique, case-insensitive), display name, role, status (`pending` / `active` / `disabled`), locale, theme | |
| `credentials` | scrypt password hash, failed-login counter, lock time | Readable only in the `system` context |
| `sessions` | SHA-256 of the session token, user, expiry, last seen | `system` context only |
| `auth_tokens` | One-time tokens: `setup`, `invite`, `reset`, `kiosk_pair`. Only the hash is stored | Admins may insert; nobody but `system` can read |
| `teams`, `team_members` | Teams and their members | |

### Places

| Table | Purpose |
|---|---|
| `floor_maps` | A drawing surface (name, width, height, optional background attachment) |
| `zones` | Area or equipment: code (unique, case-insensitive), name, parent, map, `shape` (rectangle or polygon as JSON), public `qr_code`, active flag |
| `zone_teams` | Restricts a zone to teams. A zone without rows here is visible to every member |

### Checklists and recurring work

| Table | Purpose |
|---|---|
| `templates` | Checklist template with its editable `draft` and `current_version` |
| `template_versions` | Published, immutable versions (items and settings) |
| `task_defs` | Recurring work definition: recurrence, start/end date, closed-day policy, rotation, assignees per turn, auto-publish |
| `calendar_days` | Per-day exceptions: `holiday` or `workday` |
| `occurrences` | One planned run of a task on one day (`planned` / `done` / `skipped`, `published`), unique per `(task_def_id, day)` |
| `occurrence_assignees` | Who is on duty for an occurrence |
| `occurrence_events` | History: `generate`, `publish`, `assign`, `complete`, `skip`, `reopen` |
| `inspections` | A checklist run: template version, zone, `draft` / `submitted`, summary |
| `inspection_answers` | One row per checklist item: result (`ok` / `ng` / `na` or empty), number, comment |
| `inspection_revisions` | Before/after snapshot and reason for every correction after submission |

### Corrective actions and records

| Table | Purpose |
|---|---|
| `improvements` | Corrective action / kaizen item: gapless ticket number (`seq`), status, priority, category, zone, assignee, due date, source inspection item, `recurrence_of`, action taken, review, `share_title` |
| `improvement_events` | History: `create`, `update`, `status`, `comment`, `attach`, `ref` |
| `attachments` | Photo metadata (owner, kind, MIME type, size, storage key, zone) |
| `blobs` | Photo bytes when the in-database blob store is used (`GL_BLOB_STORE=db`, tests, `/demo`) |
| `reviews` | Improvement plans and retrospectives |
| `notifications` | In-app notifications, de-duplicated per `(user_id, dedupe_key)` |
| `audit_log` | Append-only audit trail (actor, role, action, target, request id) |

### Devices and integration

| Table | Purpose |
|---|---|
| `kiosk_devices` | Paired signage displays (token hash, last seen, revoked) |
| `api_tokens` | Open Factory Link provider tokens (hash, scopes, expiry, last used, revoked) |
| `connections` | The Inventory Hub connection: origin, link origin, encrypted token, remote instance id, status |
| `remote_cache` | Cached responses from the connected instance |
| `zone_links` | Zone ↔ remote storage location mapping |
| `improvement_refs` | Explicit external references attached to an improvement |
| `rate_limits` | Fixed-window counters for rate limiting |

## Conventions

- **Optimistic concurrency.** Mutable business tables carry `version int`. Updates go through `occUpdate` in [`src/core/ops/kit.ts`](../../src/core/ops/kit.ts): the row is updated only if the caller's version still matches, otherwise the operation fails with `CONFLICT`.
- **Idempotent creates.** `inspections`, `occurrences` and `improvements` have a unique `client_request_id`. `improvements` is also unique on `(source_inspection_id, source_item_key)` so one NG item can raise at most one improvement.
- **State invariants as CHECK constraints.** For example `(status = 'done') = (completed_at is not null)` on `occurrences` and `improvements`.
- **Dates.** Calendar days are `date` columns handled as `YYYY-MM-DD` strings; timestamps are `timestamptz` and reach the application as ISO 8601 UTC strings.

## Roles and grants

| Role | Login | Used for | Privileges |
|---|---|---|---|
| Owner (for example `gemba_owner` in Docker Compose) | yes | Migrations at start-up, backup export, restore | Owns the schema. Must be a superuser or have `BYPASSRLS` (see below) |
| `gemba_app` | yes | The connection the app uses for requests | Nothing by itself (`NOINHERIT`); may `SET ROLE gl_app` |
| `gl_app` | no | Every request transaction | `USAGE` on schema `gl`, `SELECT/INSERT/UPDATE/DELETE` on tables, `EXECUTE` on functions; no DDL, no `TRUNCATE` |

Every request transaction starts with `SET LOCAL ROLE gl_app` ([`src/server/pg-db.ts`](../../src/server/pg-db.ts)), so RLS applies even when a deployment uses a single powerful database URL.

RLS is both enabled and forced on every table in `gl`. All policies are granted `TO gl_app` only. Six `SECURITY DEFINER` functions (`gl.can_zone`, `gl.has_external_ref`, `gl.notify`, `gl.next_improvement_seq`, `gl.revoke_user_tokens`, `gl.purge_expired_pairing_codes`) run as the owner and read or write tables without a matching policy, which is why the owner must be able to bypass RLS. In the Docker Compose stack the owner is the PostgreSQL superuser created by the image.

The server checks this at start-up. With PostgreSQL, if the migration role is neither a superuser nor has `BYPASSRLS`, the server refuses to start with `The migration role "<name>" must be a superuser or have BYPASSRLS`. Without that check the helpers would silently compute wrong answers.

Grant-level restrictions on `gl_app`:

| Tables | Revoked | Effect |
|---|---|---|
| `template_versions`, `audit_log`, `inspection_revisions`, `improvement_events`, `occurrence_events` | `UPDATE`, `DELETE` | Append-only. Rows disappear only when their parent row is deleted (cascade) |
| `org` | `INSERT`, `DELETE` | Exactly one organisation row |
| all tables | `TRUNCATE` | |

## Row-level security

The application sets two transaction-local settings before running any query: `gl.user_id` and `gl.role` ([`applyContext` in `src/core/db.ts`](../../src/core/db.ts)). Policies read them through helper functions.

| Context role | Who |
|---|---|
| `admin`, `leader`, `worker`, `viewer` | A signed-in user (or a demo persona) |
| `system` | Server-internal work: authentication, rate limits, the scheduler |
| `kiosk` | A paired signage display |
| `integration` | An Open Factory Link provider request |
| *(unset)* | No access at all |

Helper predicates: `is_member` = system, admin, leader, worker, viewer. `can_write` = system, admin, leader, worker. `is_staff` = system, admin, leader. `is_admin` = system, admin.

`gl.can_zone(zone_id)` is true when the zone id is null, the caller is an admin, or the caller is a leader/worker/viewer and the zone either has no team restriction or is restricted to a team the caller belongs to.

### Policy matrix

"Member" means `is_member`, "writer" means `can_write`, "staff" means `is_staff`.

| Table | Read | Write |
|---|---|---|
| `org` | member, kiosk, integration | admin (update only) |
| `users` | member; kiosk only when `org.kiosk_show_names` is on | insert/delete: admin. update: admin, or the user's own row (a trigger blocks changes to role, status and login) |
| `teams`, `team_members`, `zone_teams` | member | admin |
| `calendar_days`, `templates`, `template_versions` | member | staff |
| `floor_maps` | member, kiosk | staff |
| `zones` | member with `can_zone(id)`; kiosk | staff |
| `task_defs` | member with `can_zone(zone_id)`; kiosk | staff |
| `occurrences` | member who can see the task definition, and (published or staff); kiosk | writer who can see the task definition |
| `occurrence_assignees` | anyone who can see the occurrence (including kiosk) | writer who can see the occurrence |
| `occurrence_events` | member who can see the occurrence | writer who can see the occurrence |
| `inspections` | member with `can_zone(zone_id)`; kiosk | writer with `can_zone(zone_id)` |
| `inspection_answers`, `inspection_revisions` | member who can see the inspection | writer who can see the inspection |
| `improvements` | member with `can_zone(zone_id)`; kiosk; integration only when `share_title` is on **and** an external reference exists | writer with `can_zone(zone_id)` |
| `improvement_events` | member who can see the improvement | writer who can see the improvement |
| `improvement_refs` | member or integration, each only for improvements they can see | writer who can see the improvement |
| `attachments` | member with `can_zone(zone_id)` | writer with `can_zone(zone_id)` |
| `reviews` | member with `can_zone(zone_id)` | staff |
| `zone_links` | member who can see the zone | staff |
| `notifications` | own rows (and system) | insert: writer. update: own rows. delete: own rows (and system) |
| `audit_log` | admin | insert: any authenticated context. No update or delete |
| `connections` | member | insert/delete: admin. update: member, but a trigger lets non-admins change only the health columns |
| `remote_cache` | member | member |
| `blobs` | member | writer |
| `kiosk_devices`, `api_tokens` | admin | admin |
| `auth_tokens` | system | admin may insert. Because admins cannot read the rows, they revoke them only through `gl.revoke_user_tokens` and `gl.purge_expired_pairing_codes` |
| `credentials`, `sessions`, `rate_limits` | system | system |

The operations layer performs the same checks before it touches the database ([`src/core/domain/rules.ts`](../../src/core/domain/rules.ts) and the `roles` list of each operation). RLS is the second line of defence, not the only one.

What the two machine contexts cannot read, by construction:

- **`kiosk`** (signage) has no policy on `attachments`, `inspection_answers`, `inspection_revisions`, `occurrence_events`, `improvement_events` or `improvement_refs`. It can never read a photo, a checklist answer or comment, or a history.
- **`integration`** (provider API) can read `org`, the improvements that are shared and referenced, and the references of exactly those improvements. Nothing else.

## Triggers and functions

| Object | Kind | Purpose |
|---|---|---|
| `gl.touch` | trigger on 12 tables | Sets `updated_at` on update |
| `gl.users_guard` | trigger on `users` | Only admins may change `role`, `status` or `login` |
| `gl.users_keep_admin` | trigger on `users` | The last active admin cannot be deleted, disabled or demoted. Removals are serialised with an advisory lock, so two admins demoting each other at the same moment cannot both succeed |
| `gl.connections_guard` | trigger on `connections` | Non-admins may refresh health columns only, never the origin, link origin, token or remote instance id |
| `gl.notify` | `SECURITY DEFINER` function | De-duplicated notification insert (members cannot read each other's notifications) |
| `gl.can_zone` | `SECURITY DEFINER` function | Zone visibility check used by policies |
| `gl.has_external_ref` | `SECURITY DEFINER` function | Used by the integration policy on `improvements`; avoids a policy cycle |
| `gl.next_improvement_seq` | `SECURITY DEFINER` function | Default of `improvements.seq`. Returns the highest number plus one under a transaction-scoped advisory lock, so ticket numbers have no gaps even after a rolled-back request. It must see every improvement regardless of zone restrictions |
| `gl.revoke_user_tokens` | `SECURITY DEFINER` function | Deletes a user's outstanding invite and reset tokens. Admins cannot read token rows, so a plain `DELETE` by an admin would match nothing; admin only |
| `gl.purge_expired_pairing_codes` | `SECURITY DEFINER` function | Deletes expired or used signage pairing codes, for the same reason; admin only |

Every function pins `search_path`, and `EXECUTE` is revoked from `PUBLIC`.

## Migrations

- Migrations are listed in order in `MIGRATIONS` in [`src/core/schema/migrate.ts`](../../src/core/schema/migrate.ts). They are forward-only; there is no down migration.
- Applied migrations are recorded in `public.gl_migrations` with a SHA-256 checksum of their SQL. If the SQL of an applied migration changes, start-up fails with `Migration <id> was modified after it was applied (checksum mismatch). Applied migrations are immutable.`
- With PostgreSQL the server applies pending migrations at start-up through the owner connection unless `GL_MIGRATE_ON_START=0`. `pnpm db:migrate` applies them manually (it reads `MIGRATION_DATABASE_URL`, falling back to `DATABASE_URL`).
- To change the schema, add a new file next to `001_init.ts` and append it to `MIGRATIONS`. Never edit an applied migration. See [Customization](../guide/customization.md#adding-a-migration).
- New tables need the same treatment as in `001_init.ts`: grants to `gl_app`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, and explicit policies `TO gl_app`. A table without policies is unreadable by the application.

## Related documents

- [Architecture overview](overview.md)
- [Security model](security.md)
- [Backup and restore](../operations/backup-restore.md)
- [ADR 0002 — PostgreSQL RLS and roles](../adr/0002-postgres-rls-and-roles.md)
