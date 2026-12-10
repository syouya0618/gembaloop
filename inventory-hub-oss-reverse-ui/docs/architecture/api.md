# HTTP API (`/api/v1`)

JSON in and out. Writes require the session cookie, `Origin` = app origin and `Content-Type: application/json`.
Errors: `{ "error": { "code": "version_conflict", "details": {...}, "requestId": "…" } }` with HTTP 4xx/5xx;
codes are listed in `src/i18n/ja.ts` → `errors`. Roles: A = admin, W = worker, V = viewer.

| Method & path                                                                             | Who                    | Purpose                                                                                 |
| ----------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------- |
| GET `/health`                                                                             | anyone                 | Liveness, migration status (no secrets)                                                 |
| GET/POST `/setup`                                                                         | anyone                 | Public info / complete first-run setup with the setup code                              |
| POST `/auth/login`, `/auth/logout`                                                        | anyone / signed in     | Sign in (sets cookie) / sign out                                                        |
| POST `/invitations/accept`                                                                | link holder            | `{token, peek:true}` → who it is for; `{token, displayName, password}` → create account |
| POST `/password-resets/consume`                                                           | link holder            | Peek or set a new password                                                              |
| GET/PATCH `/me`, POST `/me/password`                                                      | signed in              | Profile, language, theme; change password                                               |
| GET `/users`, PATCH `/users/:id`, POST `/users/:id`                                       | A                      | List users + invitations; change role/status; create reset link                         |
| GET/POST `/invitations`, DELETE `/invitations/:id`                                        | A                      | Invite / revoke                                                                         |
| GET/PATCH `/workspace`                                                                    | signed in / A          | Settings (name, default language, retention, custom fields)                             |
| GET/POST `/sessions` (`?deleted=1` for A)                                                 | all / A                | List / create (`prepare: "items"` creates planned lines)                                |
| GET/PATCH `/sessions/:id`                                                                 | all / A                | Read / rename, due date, note                                                           |
| POST `/sessions/:id/close` `reopen` `delete` `restore`                                    | A                      | State changes (`expectedVersion`)                                                       |
| GET `/sessions/:id/overview`, `/revision`                                                 | all                    | Dashboard data; polling counter                                                         |
| GET/POST `/sessions/:id/lines` (`?q&category&location&state&page&pageSize`, `?deleted=1`) | all / A,W              | List / create line (`clientRequestId`)                                                  |
| GET/PATCH `/lines/:id`, POST `/lines/:id/quantity` `delete` `restore`                     | all / A,W              | Read / edit with `expectedVersion`                                                      |
| GET `/sessions/:id/lookup?code=`                                                          | all                    | Barcode/SKU lookup                                                                      |
| GET/POST `/sessions/:id/duplicates`                                                       | all / A,W              | Duplicate groups / mark reviewed (`signature`)                                          |
| GET/POST `/sessions/:id/exports`                                                          | all / A                | Export history / create `final` or `draft`                                              |
| GET `/exports/:id/download?format=csv&bom=1&locale=ja` (or `format=json`)                 | all (final), A (draft) | Render a stored snapshot                                                                |
| GET/POST `/masters/:kind`, PATCH `/masters/:kind/:id`, POST `/masters/:kind/reorder`      | all / A                | categories, locations, units                                                            |
| GET/POST `/items`, PATCH `/items/:id`                                                     | all / A                | Item master (search, paging)                                                            |
| POST `/imports/preview`, `/imports/commit`                                                | A                      | CSV import with plan fingerprint                                                        |
| GET `/imports/template?kind&locale`                                                       | anyone                 | Static CSV template with fictional sample rows (no data from the database)              |
| GET `/audit` (`?before&action&verify=1`)                                                  | A                      | Audit log / verify chain                                                                |
| POST `/admin/purge-expired` `{dryRun}`                                                    | A                      | Permanently remove expired deleted sessions                                             |
| POST `/admin/backup` `{password}`                                                         | A                      | Full JSON backup (re-authentication)                                                    |

Custom fields on line edits (`PATCH /lines/:id`): keys that are not sent keep their stored value, `""` clears a
value, and keys of fields removed from the workspace settings are ignored (their stored values are kept). New lines
accept only configured keys.
