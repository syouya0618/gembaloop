# Installation

[日本語](install.ja.md)

This guide covers a real, self-hosted installation. To only look at the product first, see the [5-minute demo](demo-5min.md).

> **Status (2026-12-07).** The application was tested on the embedded database (PGlite) and through browser-driven end-to-end flows against a production build. The Docker Compose stack and a real PostgreSQL server were **not** run on the machine where this version was written. Run `pnpm smoke:compose` (see [Verify the installation](#verify-the-installation)) on your machine before relying on a deployment.

## Requirements

| | Requirement |
|---|---|
| Recommended | Docker with the Compose plugin |
| Without Docker | Node.js 22.12 or newer, pnpm (through Corepack), PostgreSQL 15 or newer |
| Host | Any always-on PC, mini PC or NAS that can run the above; plan for roughly 1 GB of free memory for the app and the database |
| Clients | A current evergreen browser on iPad, Android, iPhone or PC |
| Not required | Any paid service, cloud account, e-mail service or external AI |

## Install with Docker Compose

The stack in [`docker-compose.yml`](../../docker-compose.yml) starts two services, `app` and `db` (PostgreSQL 17), with two named volumes: `db-data` (database) and `app-data` (uploaded photos, mounted at `/data`).

1. Get the source code and change into its directory.

2. Create the configuration file.

   ```sh
   cp docker/env.example .env
   ```

3. Generate three secrets and put them into `.env` as `GL_DB_OWNER_PASSWORD`, `GL_DB_APP_PASSWORD` and `GL_SECRET_KEY`. Run the command three times, once for each value.

   ```sh
   openssl rand -hex 32
   ```

   Never commit `.env`. See [Configuration](configuration.md) for every variable.

4. Build and start.

   ```sh
   docker compose up -d --build
   ```

   On first start the database container creates the restricted roles ([`docker/initdb/01-roles.sh`](../../docker/initdb/01-roles.sh)) and the app applies the migrations.

5. Read the first-run setup code from the app log.

   ```sh
   docker compose logs app | grep "setup code"
   ```

   The line looks like `[gemba-loop] First-run setup code: XXXX-XXXX-XXXX`. The server prepares itself on the first request it receives (the container health check sends one), so the line can take up to about a minute to appear. If you set `GL_SETUP_CODE` in `.env`, that value is the code and nothing is printed. If no line appears and the health check below reports `unavailable`, see [Troubleshooting](../operations/troubleshooting.md#installation-and-start-up).

6. Open `http://localhost:3000/setup` on the same machine. Enter the setup code, the organisation name, and the name, login and password (10 characters or more) of the first administrator.

7. You are signed in as the administrator. Continue with the [Administrator manual](admin-manual.md).

The setup code can be used once. After setup is complete, `/setup` only shows a link to the sign-in page.

### Verify the installation

```sh
curl http://localhost:3000/api/v1/health
```

`{"status":"ok"}` means the app can reach the database.

To test a fresh installation end to end without touching your data, run the smoke test. It builds the image, starts a throw-away stack on host port 3999, performs first-run setup, checks that an unauthenticated API call is rejected, that the application database role cannot run DDL and that data survives a restart, then removes everything it created.

```sh
pnpm smoke:compose
```

## Access from other devices (LAN)

The Compose file publishes the app on `127.0.0.1` only. Tablets and phones on the same network cannot reach it until you put a reverse proxy in front.

1. Run a TLS-terminating reverse proxy you control (for example Caddy, nginx or the reverse proxy built into a NAS) that forwards to `http://127.0.0.1:3000`.
2. Give it a host name the devices can resolve and a certificate they trust.
3. In `.env`, set `GL_PUBLIC_ORIGIN` to the https URL people will type, for example `https://gemba.example.internal`.
4. Set `GL_TRUST_PROXY=1` so that rate limits are counted per client address instead of globally. Do this **only** when every request passes through your own proxy; otherwise clients could forge the forwarded headers.
5. Restart: `docker compose up -d`.

Why TLS matters here:

- When `GL_PUBLIC_ORIGIN` starts with `https://`, the session and signage cookies are marked `Secure`.
- Browsers only allow camera access, service workers and app installation on secure origins (https, or `localhost`). Without TLS, QR scanning with the in-app camera and installing the app to the home screen will not work on other devices.
- QR labels contain `GL_PUBLIC_ORIGIN`. Set the final URL before printing labels.

Do not expose the app directly to the internet without understanding the [security model](../architecture/security.md).

## Updating

Migrations are forward-only: there is no automatic way back to an older schema.

1. Take a backup ([Backup and restore](../operations/backup-restore.md)).
2. Get the new source code (for example `git pull`).
3. Rebuild and restart.

   ```sh
   docker compose up -d --build
   ```

4. Pending migrations run automatically at start-up through the owner connection. Check `docker compose logs app` for a `migrations applied` line or an error.

To go back to an older version, restore the backup you took in step 1 into an installation of that older version.

## Stopping and removing

| Command | Effect |
|---|---|
| `docker compose stop` | Stops the containers. Data is kept |
| `docker compose down` | Removes the containers. The volumes `db-data` and `app-data` are kept |
| `docker compose down -v` | Removes the containers **and deletes all data and photos** |

## Running without Docker (existing PC or NAS)

Use this when the host already runs PostgreSQL, or cannot run containers.

1. Install Node.js 22.12 or newer and enable Corepack (`corepack enable`) so that the pinned pnpm version is used.

2. Create a database and the roles. As a PostgreSQL superuser:

   ```sql
   create role gemba_owner login superuser password '<owner password>';
   create database gemba owner gemba_owner;
   create role gl_app nologin;
   create role gemba_app login password '<app password>' noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
   grant gl_app to gemba_app;
   revoke all on database gemba from public;
   grant connect on database gemba to gemba_app;
   ```

   The owner role must be a superuser or have `BYPASSRLS`; the server refuses to start otherwise. See [Database](../architecture/database.md#roles-and-grants) for the reason.

3. Set the environment (in the shell, in your service manager, or in a `.env` file in the project directory):

   ```sh
   DATABASE_URL=postgres://gemba_app:<app password>@localhost:5432/gemba
   MIGRATION_DATABASE_URL=postgres://gemba_owner:<owner password>@localhost:5432/gemba
   GL_SECRET_KEY=<output of openssl rand -hex 32>
   GL_PUBLIC_ORIGIN=http://localhost:3000
   GL_DATA_DIR=/var/lib/gemba-loop
   ```

   `GL_DATA_DIR` must be writable by the user that runs the app and must not be served by any web server.

4. Install, build and start.

   ```sh
   pnpm install --frozen-lockfile
   pnpm build
   pnpm start
   ```

   `pnpm start` listens on port 3000. (The Docker image is built differently, with `GL_STANDALONE=1`, and runs Next.js' standalone server.)

5. Read the setup code from the process output and open `/setup`, as in the Docker steps above.

Keep the process running with your platform's service manager, and put the same TLS reverse proxy in front for LAN access.

A NAS that can run Docker Compose should use the Compose stack instead; make sure the two volumes live on storage that is included in the NAS backup.

## Evaluating with sample data

For a local look at the signed-in application with synthetic data, without PostgreSQL:

```sh
pnpm install
pnpm build
GL_DB=pglite GL_SEED_SAMPLE=1 pnpm start -H 127.0.0.1
```

This uses an embedded single-process database under `./data/pglite` and loads the sample site. No `GL_SECRET_KEY` is needed in this mode; a fixed development key is used. Without `GL_SEED_SAMPLE=1` the same command starts an empty installation and prints a setup code. Sample logins are `admin@demo.invalid`, `leader@demo.invalid`, `tanaka@demo.invalid` (worker) and `guest@demo.invalid` (viewer); the password for all of them is `demo-password-1234`. The password is public by design: never use this profile for real data, and never expose it to a network. `-H 127.0.0.1` keeps it reachable from this computer only; without it, `next start` listens on all network interfaces (`0.0.0.0`).

## Free hosting tiers

GembaLoop is designed for a machine you own. Free tiers of hosting platforms are not a tested target. If you try one, check these constraints first:

| Need | Why | What goes wrong otherwise |
|---|---|---|
| A long-running Node.js process | Schedules and daily notifications are produced by an in-process timer (at start-up and about every 10 minutes) | On platforms that freeze or stop idle instances, the timer does not run while frozen; occurrences and notifications appear only after the next start |
| PostgreSQL 15 or newer with an owner role that is a superuser or has `BYPASSRLS` | The schema forces row-level security and relies on `SECURITY DEFINER` helpers that run as the owner | The server checks the migration role at start-up and refuses to run when it is neither. Managed databases that offer no such role cannot be used |
| A persistent disk for photos | Photos are files under `GL_DATA_DIR/blobs` | On ephemeral disks photos vanish on every restart or deploy. Set `GL_BLOB_STORE=db` to keep them in the database instead |
| Request bodies up to 10 MB (photos), more for backup restore | Uploads go through the app | Platforms with small body limits reject photos or backups |

None of this has been tested on a hosting platform. No public deployment of GembaLoop exists.

## Related documents

- [Configuration](configuration.md)
- [Backup and restore](../operations/backup-restore.md)
- [Troubleshooting](../operations/troubleshooting.md)
- [Security model](../architecture/security.md)
