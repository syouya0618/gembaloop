# 設定リファレンス / Configuration reference

All settings are environment variables. Template with explanations: [`env.example`](../../env.example).
すべて環境変数で設定します。`env.example` をコピーして使います（Node.js は `.env.local`、Docker Compose は `.env`）。

| Variable                  | Required                  | Secret          | Meaning / 意味                                                                                                                           |
| ------------------------- | ------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`            | for shared use            | **yes**         | `pglite:./data/inventory-hub` (embedded) or `postgres://user:password@host:5432/db`. Empty → demo only. 未設定ならデモのみ               |
| `MIGRATION_DATABASE_URL`  | no                        | **yes**         | Owner connection for migrations, setup code and CLI tools when `DATABASE_URL` uses a restricted runtime role                             |
| `PUBLIC_ORIGIN`           | recommended in production | no              | `https://inventory.example.com` — invitation links and CSRF origin check. 公開URL                                                        |
| `TRUST_PROXY`             | no                        | no              | `true` only behind your own reverse proxy: the client address for rate limits is the rightmost `X-Forwarded-For` entry (one trusted hop) |
| `SESSION_TTL_HOURS`       | no                        | no              | Sign-in lifetime, sliding (default 72). 共有タブレットでは短く                                                                           |
| `DB_AUTO_MIGRATE`         | no                        | no              | Apply migrations at start (default `true`)                                                                                               |
| `DB_POOL_MAX`             | no                        | no              | PostgreSQL connection pool size (default 10)                                                                                             |
| `DB_STATEMENT_TIMEOUT_MS` | no                        | no              | Per-statement timeout (default 15000)                                                                                                    |
| `DB_CONNECT_TIMEOUT_MS`   | no                        | no              | Connection timeout (default 5000)                                                                                                        |
| `LOG_LEVEL`               | no                        | no              | `debug` / `info` / `warn` / `error`                                                                                                      |
| `SETUP_CODE_FILE`         | no                        | treat as secret | Also write the one-time setup code to this file (mode 600); delete it after setup                                                        |
| `POSTGRES_PASSWORD`       | Docker only               | **yes**         | Owner password of the bundled PostgreSQL (letters/digits)                                                                                |
| `RUNTIME_DB_PASSWORD`     | Docker only               | **yes**         | Password of the restricted runtime role (letters/digits)                                                                                 |
| `APP_PORT`                | Docker only               | no              | Host port (default 3000)                                                                                                                 |

`pnpm doctor` checks the values without printing secrets. Invalid values stop the server with a clear message.
`pnpm doctor` で設定と DB 接続を診断できます（秘密の値は表示しません）。

## Runtime role

For PostgreSQL servers, run the app as a role that owns nothing and cannot bypass Row Level Security:

1. As the database owner run [`db/roles/create-runtime-role.sql`](../../db/roles/create-runtime-role.sql) (replace the password).
2. `DATABASE_URL=postgres://inventory_runtime:<password>@host/db` and `MIGRATION_DATABASE_URL=postgres://<owner>:<password>@host/db`.
3. Start the app; migrations and the setup code use the owner connection automatically.

Docker Compose does this for you (`db/docker-init/10-runtime-role.sh`). With the embedded driver there is a single
in-process superuser; the app still runs every request as `ih_app` (see ADR 0002 for the limits).

## Managed PostgreSQL notes

- Use the provider's direct (session) connection string; add `?sslmode=require` if the provider requires TLS.
- The migration creates role `ih_app` and grants it to the connecting user; the owner needs the CREATEROLE privilege
  (standard on Supabase's `postgres` user and Neon's owner role).
- Tables are created in schema `ih`, which Supabase's REST API does not expose unless you add it.
