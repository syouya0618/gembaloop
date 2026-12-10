# Get started with Docker Compose

[日本語](QUICKSTART.ja.md) · [README](../README.md)

Use a machine with Docker and Compose, a terminal, and a current browser. First-time setup pulls public images and dependencies. Test from the host before opening access to other devices.

## GembaLoop

1. Download and extract the ZIP. Open a terminal in the top-level directory and run `cd gembaloop-safe-restore-docs-source`.
2. For a fresh installation, run `cp -n docker/env.example .env`. Keep any existing settings. Generate three different values with `openssl rand -hex 32` and set `GL_DB_OWNER_PASSWORD`, `GL_DB_APP_PASSWORD`, and `GL_SECRET_KEY`. Keep the values private.
3. Run `docker compose up -d --build`, then `docker compose logs app`. Use the setup code at <http://localhost:3000/setup> on the host to create the first administrator.
4. Follow the [full install guide](../gembaloop-safe-restore-docs-source/docs/guide/install.md). Test a fictional inspection through correction and completion before using real data.

## Inventory Hub OSS

1. From the top-level directory, run `cd inventory-hub-oss-reverse-ui`. For a fresh installation run `cp -n env.example .env`.
2. Generate two different values with `openssl rand -hex 32` and set `POSTGRES_PASSWORD` and `RUNTIME_DB_PASSWORD`.
3. If GembaLoop runs on the same host, set `APP_PORT=4000` before running `docker compose up -d --build`. When running on its own, keep the default of 3000.
4. Find the setup code with `docker compose logs app`. From the host open <http://localhost:4000>, or <http://localhost:3000> if standalone, and create the first administrator.
5. Follow the [illustrated quick start](../inventory-hub-oss-reverse-ui/docs/quickstart/README.md). Use fictional records to check zero versus uncounted, duplicate review, close, and CSV export.

## Pairing, stopping, and recovery

- Keep the app and database ports private. Use a trusted HTTPS reverse proxy for other devices. Do not reuse credentials.
- **For a reverse proxy running on the same host**, point the GembaLoop HTTPS hostname to `127.0.0.1:3000` and a separate Inventory Hub HTTPS hostname to `127.0.0.1:4000`. The Caddy example in the Inventory Hub component guide uses `3000` for standalone installations; change its upstream to `4000` for this paired setup. A proxy running in its own container should use the app service names on a dedicated Docker network, not the proxy container's loopback address.
- First visit both HTTPS hostnames and confirm that each opens the correct app's sign-in or setup page. Running both apps does not pair them automatically. To connect them, follow the [read-only pairing guide for named HTTPS origins](../gembaloop-safe-restore-docs-source/docs/integration/inventory-hub.md), then confirm both read directions with fictional data.
- References to push-triggered CI in the component guides are historical upstream instructions. The companion release does not run that CI, and the preserved `.reference` files are not executed. See the [verification record](VERIFICATION.md) for evidence from this paired release.
- Run `docker compose stop` and `docker compose start` in the appropriate app directory to pause and resume. Do not use `docker compose down -v` just to stop an app: it deletes volumes.
- Before going live, rehearse restoration into a separate instance: [GembaLoop](../gembaloop-safe-restore-docs-source/docs/operations/backup-restore.md) · [Inventory Hub](../inventory-hub-oss-reverse-ui/docs/deployment/backup-restore.md).
