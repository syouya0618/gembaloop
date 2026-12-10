# Configuration

[日本語](configuration.ja.md)

GembaLoop is configured in two places:

- **Environment variables**, read once at server start-up ([`src/server/config.ts`](../../src/server/config.ts)). They cover the database, secrets, storage and the integration allow-list. Changing one requires a restart.
- **Settings inside the app** (Settings → Organisation), stored in the database. They cover the organisation name, time zone, language, closed weekdays and policy switches.

## Environment variables

### Required for a real deployment

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | — | PostgreSQL connection used for every request. The role must be allowed to `SET ROLE gl_app`. Required unless `GL_DB=pglite` |
| `MIGRATION_DATABASE_URL` | value of `DATABASE_URL` | Owner connection, used only for migrations at start-up, backup export and restore |
| `GL_SECRET_KEY` | — | At least 32 random characters. Signs CSRF tokens and encrypts the stored integration token. In production with PostgreSQL the server refuses to start without it |
| `GL_PUBLIC_ORIGIN` | `http://localhost:3000` | The URL people type to reach the app, without a trailing slash. Used for QR codes and links; session cookies are marked `Secure` when it starts with `https://` |

Generate each secret with `openssl rand -hex 32`.

### Optional

| Variable | Default | Meaning |
|---|---|---|
| `GL_SETUP_CODE` | *(unset)* | Fixed first-run setup code, at least 8 characters. When unset, a random code is printed to the server log on first start |
| `GL_TRUST_PROXY` | `0` | Set to `1` only behind a reverse proxy you control. The server then uses the **last** entry of `X-Forwarded-For` (the address your proxy appended) as the rate-limit key, and trusts `X-Forwarded-Host` for the same-origin check |
| `GL_DATA_DIR` | `./data` (`/data` in the Docker image) | Directory for uploaded photos (`blobs/`) and, in PGlite mode, the embedded database (`pglite/`) |
| `GL_BLOB_STORE` | `fs` | `fs` stores photos as files under `GL_DATA_DIR/blobs`. `db` stores them in the `gl.blobs` table |
| `GL_MIGRATE_ON_START` | `1` | Set to `0` to stop the server from applying migrations at start-up (then run `pnpm db:migrate` yourself) |
| `GL_INTEGRATION_ORIGINS` | *(empty)* | Comma-separated origins an administrator may connect to as Inventory Hub, for example `https://inventory.example.internal`. Empty means the integration cannot be configured |
| `GL_INTEGRATION_PRIVATE_HOSTS` | *(empty)* | Comma-separated host names from the list above that are allowed to resolve to private (LAN) addresses |

Boolean variables accept `1`, `true`, `0`, `false` or an empty value. An optional variable that is present but empty is treated as not set, which is what Docker Compose passes for settings you leave blank in `.env`.

### Development and evaluation only

Never use these with real data.

| Variable | Meaning |
|---|---|
| `GL_DB` | `postgres` or `pglite`. `pglite` runs an embedded single-process database stored under `GL_DATA_DIR/pglite`. When unset: `postgres` if `DATABASE_URL` is set or `NODE_ENV=production`, otherwise `pglite` |
| `GL_SEED_SAMPLE` | `1` loads the synthetic sample data and sample logins when the database is empty |
| `GL_ALLOW_LOOPBACK_HTTP` | `1` allows plain `http://` to a loopback Inventory Hub for local integration tests |
| `GL_PGLITE_MEMORY` | `1` keeps the PGlite database in memory instead of on disk (read directly in [`src/server/runtime.ts`](../../src/server/runtime.ts)) |

With `GL_DB=pglite` the server starts without `GL_SECRET_KEY` and uses a fixed, publicly known development key. The embedded database exists for local evaluation, development and automated tests only. `GL_SEED_SAMPLE=1` adds the sample data and the sample logins on top.

### Docker Compose only

These are read by [`docker-compose.yml`](../../docker-compose.yml), not by the application. The template is [`docker/env.example`](../../docker/env.example).

| Variable | Default | Meaning |
|---|---|---|
| `GL_DB_OWNER_PASSWORD` | — (required) | Password of the database owner role `gemba_owner` |
| `GL_DB_APP_PASSWORD` | — (required) | Password of the restricted login role `gemba_app` |
| `GL_PORT` | `3000` | Host port, bound to `127.0.0.1` |

Use hex characters only for the two database passwords: they are placed into connection URLs without escaping.

The Compose file passes `GL_SECRET_KEY`, `GL_PUBLIC_ORIGIN`, `GL_TRUST_PROXY`, `GL_INTEGRATION_ORIGINS`, `GL_INTEGRATION_PRIVATE_HOSTS` and `GL_SETUP_CODE` through to the app container. Other application variables (for example `GL_BLOB_STORE` or `GL_MIGRATE_ON_START`) are not passed through; to use them, add them to the `environment:` block of the `app` service.

### Tooling

| Variable | Used by | Meaning |
|---|---|---|
| `GL_TEST_DATABASE_URL` | `pnpm test` | Run the integration tests against a real PostgreSQL instead of PGlite. `pnpm test:postgres:local` sets it for you |
| `GL_WRITE_GENERATED` | `pnpm openapi` | Regenerate `docs/api/operations.json` and `contract/openapi.open-factory-link.json` |
| `GL_E2E_PORT` | `pnpm test:e2e` | Port of the server that Playwright starts (default `3210`) |
| `GL_STANDALONE` | `pnpm build` | `1` builds the self-contained Next.js `standalone` output. The Dockerfile sets it; a plain `pnpm build && pnpm start` uses the normal output |

## Settings in the app

Settings → Organisation (administrators only):

| Setting | Default | Effect |
|---|---|---|
| Organisation / site name | `GembaLoop` (set during first-run setup) | Shown in the header, on the login screen and on signage |
| Time zone (IANA name) | `Asia/Tokyo` | Defines "today", due dates and overdue checks |
| Default language | Japanese | Used until a person chooses their own language |
| Regular closed weekdays | Saturday and Sunday | Recurring tasks treat these days as closed. Per-day exceptions are set in Schedule |
| Separate reviewer | on | The person assigned to an improvement cannot confirm it as done; a leader or admin confirms |
| Allow self-registration | off | Shows "Request an account" on the login screen. New accounts stay pending until an admin approves them |
| Show assignee names in signage mode | off | Names are hidden on wall displays unless enabled |

The same screen shows the installation's instance id and lets an admin regenerate it. See [Backup and restore](../operations/backup-restore.md#instance-id) for when to do that.

Language, theme (system / dark / light) and password are per person, under the account menu at the top right.

## What changing a value does

| Change | Consequence |
|---|---|
| `GL_SECRET_KEY` | Sessions stay valid (they do not depend on the key); open browser tabs fetch a new CSRF token automatically. The stored Inventory Hub token can no longer be decrypted, so the integration reports "not connected" (the connection test says the stored token cannot be decrypted) until an administrator enters the token again in Settings → Integrations. Daily work is not affected |
| `GL_PUBLIC_ORIGIN` | Printed QR labels still contain the old origin and must be reprinted. If the host name changes, browsers do not send the old session cookie to the new host and people sign in again |
| `GL_BLOB_STORE` | Existing photos are not moved between the file system and the database, so they can no longer be displayed. Decide before uploading photos; to switch later, download a backup first and restore it after the change |
| `GL_INTEGRATION_ORIGINS` (origin removed) | The saved connection can no longer fetch. Cached data is shown as stale for up to 24 hours, then not at all, and the connection test fails until the origin is listed again |

## Related documents

- [Installation](install.md)
- [Security model](../architecture/security.md)
- [Troubleshooting](../operations/troubleshooting.md)
