# Troubleshooting

[日本語](troubleshooting.ja.md)

Each entry describes behaviour that follows from the code. Quoted messages are the English texts the application produces.

## First: where to look

| Source | How |
|---|---|
| Health | `curl http://localhost:3000/api/v1/health` returns `{"status":"ok"}` or `{"status":"unavailable"}` |
| Server log | `docker compose logs app` (or the output of `pnpm start`). Lines are JSON with `level`, `msg` and `at` |
| A specific error | Every error response carries a `requestId`. Unexpected errors are logged as `unhandled request error` with the same id |
| Audit log | Settings → Audit log (administrators) |

The health endpoint deliberately reveals nothing. To see *why* the server is unavailable, open any page of the app once and read the newest `unhandled request error` line in the log.

## Installation and start-up

### The setup code is lost, or never appeared

- A new code is issued at every start until setup is complete, and the previous one stops working. Restart and read the log again:

  ```sh
  docker compose restart app
  docker compose logs app | grep "setup code"
  ```

- The server prepares itself on the first request. If nothing is printed yet, open the site or wait for the container health check.
- If `GL_SETUP_CODE` is set, that value is the code and nothing is printed.
- The generated code may be typed in lower case. A code set through `GL_SETUP_CODE` must be typed exactly as configured.

### The app is "unavailable" after starting

| Log message contains | Cause | Fix |
|---|---|---|
| `DATABASE_URL is required` | No database URL in production mode | Set `DATABASE_URL`, or start with `GL_DB=pglite` for a local evaluation |
| `GL_SECRET_KEY must be set to at least 32 random characters in production` | Missing or short key with PostgreSQL | Generate one with `openssl rand -hex 32` |
| `The migration role "<name>" must be a superuser or have BYPASSRLS` | The owner connection (`MIGRATION_DATABASE_URL`, or `DATABASE_URL` when that is unset) uses a role that is subject to row-level security | Use a superuser, or run `ALTER ROLE <name> BYPASSRLS` as a superuser. See [Database](../architecture/database.md#roles-and-grants) |
| `Too small` and a path of `GL_SETUP_CODE` | `GL_SETUP_CODE` is set but shorter than 8 characters | Use 8 characters or more, or leave it empty to get a random code |
| `Invalid URL` | An entry of `GL_INTEGRATION_ORIGINS` is not a URL | Use full origins such as `https://inventory.example.internal`, separated by commas |
| A PostgreSQL connection or authentication error | The database is not reachable or the password is wrong | See [The app cannot reach the database](#the-app-cannot-reach-the-database) |
| `Migration … was modified after it was applied` | See [Migration checksum mismatch](#migration-checksum-mismatch) | |

A failed start is retried on the next request, but environment variables are read from the process environment: after changing `.env`, run `docker compose up -d` so the container is recreated.

### The app cannot reach the database

1. `docker compose ps` — is `db` healthy?
2. The database roles are created **once**, when the database volume is first initialised. Changing `GL_DB_OWNER_PASSWORD` or `GL_DB_APP_PASSWORD` in `.env` afterwards does not change the passwords stored in the database. Put the original values back, or change the role passwords inside PostgreSQL to match.
3. Without Docker, check that the login role was granted `gl_app` (`grant gl_app to gemba_app`). Without it every request fails when switching roles.

### Migration checksum mismatch

Message: `Migration <id> was modified after it was applied (checksum mismatch). Applied migrations are immutable.`

A migration file that was already applied to this database has been edited. Restore the original content of that file (for example from version control) and put your change into a **new** migration. See [Customization](../guide/customization.md#adding-a-migration). Do not edit the `public.gl_migrations` table to silence the error.

## Signing in

### "This account is temporarily locked after repeated failures"

Eight wrong passwords in a row lock the account for 15 minutes. Wait, or have an administrator issue a reset link (Settings → Users & teams); setting a new password clears the lock.

### "Too many requests" on the login page for everyone

Unauthenticated requests are limited per client. Without `GL_TRUST_PROXY=1` the server cannot tell clients apart, so everyone shares one allowance (30 attempts per 5 minutes per action). Behind your own reverse proxy, set `GL_TRUST_PROXY=1`. The limit resets by itself.

### Sign-in succeeds but the login page comes straight back

The session cookie is marked `Secure` when `GL_PUBLIC_ORIGIN` starts with `https://`. If people then open the app over plain http, the browser does not send the cookie. Use the https address, or set `GL_PUBLIC_ORIGIN` to the address people really use.

### "Cross-origin request blocked" or "Cross-site request blocked"

The `Origin` of the request does not match the server's idea of its own address. Set `GL_PUBLIC_ORIGIN` to exactly the scheme, host and port shown in the browser's address bar. If a reverse proxy rewrites the `Host` header, either preserve it or have the proxy send `X-Forwarded-Host` and set `GL_TRUST_PROXY=1`.

### "Missing or invalid CSRF token"

The browser client fetches a fresh token and retries once by itself, so users normally never see this. It appears for scripts that call the API without the `X-GL-CSRF` header; see [HTTP API](../architecture/api.md#authentication-and-csrf). After 14 days without activity the session itself has expired and the app returns to the login page.

### "This account is waiting for approval by an administrator"

The account was created by self-registration, or was invited and not yet activated. An administrator approves it under Settings → Users & teams.

### Every administrator has lost access

Keep at least two administrator accounts: a second administrator can simply issue a reset link.

If nobody can sign in as an administrator any more, whoever operates the server (database owner access) can create a one-time reset link directly in the database. The application stores only the SHA-256 of a link token, so you generate the token yourself and insert its hash:

```sh
TOKEN="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"   # 43 URL-safe characters
docker compose exec -T db psql -U gemba_owner -d gemba -v token="$TOKEN" -v login="admin@example.com" <<'SQL'
insert into gl.auth_tokens (id, kind, token_hash, user_id, expires_at)
select gen_random_uuid(), 'reset', encode(sha256(convert_to(:'token', 'UTF8')), 'hex'), u.id, now() + interval '1 hour'
  from gl.users u where lower(u.login) = lower(:'login');
SQL
echo "Open within one hour: <your GL_PUBLIC_ORIGIN>/reset/$TOKEN"
```

`INSERT 0 1` means the link exists (`INSERT 0 0`: no account with that login). Opening it lets you set a new password; that also clears a lock and signs out every existing session of the account. The link works once. If the account itself was disabled, re-enable it first with `update gl.users set status = 'active' where lower(login) = lower('admin@example.com');` in the same `psql` session.

The SQL statement is covered by an automated test (`tests/integration/regressions.test.ts`); the surrounding `docker compose … psql` invocation was written from the Compose file and has not been executed. Treat database owner access accordingly: whoever has it can take over any account.

## Daily work

### A task does not appear

| Check | Where |
|---|---|
| Is the recurring task active, and has its start date arrived? | *Schedule & rota* → *Recurring tasks* |
| Is "publish automatically" off? Then the turns must be published | Rota view → publish button |
| Is the day a closed day with the policy "skip"? | *Schedule & rota* → *Closed days*; Settings → Organisation |
| Is it more than 42 days ahead? | Tasks are generated 42 days ahead |
| Is the zone restricted to a team the person is not in? | Settings → Zones |
| Did the server just start? | Tasks are generated on the first request after start-up and then about every 10 minutes |

### The rota did not change after editing a recurring task

Saving re-plans only the open future. Today and the past, turns that were published by hand, recorded work and turns that were reassigned by hand are never changed.

### "… was changed by someone else"

Two people edited the same record. The screen has already reloaded the current version; review it and repeat the change.

### "The checklist is incomplete"

A required item has no answer, or an NG item lacks a required comment or photo. The screen marks the items and jumps to the first one.

### Records stay "unsent"

Open the unsent badge at the top and press **Send now**. Items marked **Conflict** need a choice between this device's copy and the server's. Items marked **Rejected** show the server's reason and can only be discarded. Signing out discards your own unsent records, after a warning.

If the badge reads **Parked records**, the device holds unsent records of another user. They are sent only when that person signs in on this device; nobody else can send or see them.

## Photos

| Message or symptom | Cause | Fix |
|---|---|---|
| "Only JPEG, PNG or WebP photos are accepted" | The file's content is another format (for example HEIC, GIF or PDF), whatever its extension | Convert it, or take the photo through the app's "Add photo" button |
| "File is too large (max 10 MB)" | Over 10 MB | Reduce the resolution |
| "The image could not be read" | Damaged file, or more than 40 megapixels | Use another file |
| "At most 20 photos per record" | Limit per check or improvement | Delete unneeded photos |
| "Content-Length is required for uploads" | A script or proxy sent the upload without a declared length (chunked) | Send the upload with a `Content-Length` header; make sure the proxy does not strip it |
| Upload fails with an error page from the proxy | The reverse proxy's request-size limit is below 10 MB | Raise the proxy's limit |
| Old photos show only their description | The file is missing in `GL_DATA_DIR/blobs`: the photo volume was not restored, or `GL_BLOB_STORE` was changed | Restore the volume, or switch the setting back |

## QR labels and signage

| Symptom | Cause | Fix |
|---|---|---|
| A scanned label opens the wrong address | The label was printed with an older `GL_PUBLIC_ORIGIN` | Reprint the labels |
| "No zone matches this QR code" | The zone is inactive, or the person may not see it | Check the zone and its team restriction |
| No in-app scanner is offered | The browser lacks a built-in barcode reader | Scan with the device's camera app, or type the code |
| The camera cannot be used | Permission denied, or the page is not served over https | Allow the camera; serve the app over https |
| "The pairing code is invalid or has expired" | Codes last 10 minutes and work once | Issue a new code |
| A paired display shows the pairing form again | The display was revoked or its cookie was cleared | Pair it again with a new code |
| The board says "Not updating" | The display could not refresh for over 100 seconds | Check the display's network and the server |

## Integration

Administrators see the last error under Settings → Integrations.

| Message or status | Meaning | Fix |
|---|---|---|
| "This origin is not on the server allow-list. Ask the server operator to add it to GL_INTEGRATION_ORIGINS." | The operator has not allowed that origin | Add the exact origin (scheme, host, port) to `GL_INTEGRATION_ORIGINS` and restart |
| "Enter the token again when the destination changes" | The peer origin changed | Enter the peer's token again |
| Status **Failed** after the test | Wrong product, unsupported contract version, missing `inventory:read` scope, a different instance, or the peer was unreachable | Read the message shown by the test |
| Status **Revoked** | The peer answered 401 or 403 | Create a new token on the peer and enter it |
| **Stale** badge | The latest fetch failed; a copy up to 24 hours old is shown | Check the peer; data refreshes on the next successful fetch |
| `Private network destinations must be allow-listed explicitly` | The host resolves to a LAN address | Add the host name to `GL_INTEGRATION_PRIVATE_HOSTS` |
| `Destination address is not allowed` | The host resolves to a link-local or cloud-metadata address. These are refused even for hosts in `GL_INTEGRATION_PRIVATE_HOSTS` | Use a host with a routable or private LAN address |
| `HTTPS is required` | Plain http to a non-loopback peer | Use https |
| The panel stays unavailable for a minute after the peer is back | After a failed fetch the peer is not contacted again for 60 seconds | Wait a minute and reload |
| `Timed out`, `Connection failed`, `Destination host could not be resolved` | Network or DNS problem towards the peer; the timeout is 5 seconds | Check connectivity from the server |
| `Redirects are not followed` | The peer answered with a redirect | Use the peer's final origin |
| After changing `GL_SECRET_KEY` the integration shows no data and the connection test says "The stored token cannot be decrypted" | The token was encrypted with the previous key | Enter the token again under Settings → Integrations |

## Backup and restore

| Message | Cause | Fix |
|---|---|---|
| "Photo files exceed 300 MB. Use pg_dump …" | Too many photos for the in-app backup | Use [`pg_dump` and the photo volume](backup-restore.md#pg_dump-and-the-photo-volume) |
| "This is not a valid GembaLoop backup file" | Wrong file, or a file saved from the API with its `{"data": …}` envelope | Use the file downloaded from Settings → Backup |
| "Backup schema version X does not match this installation (Y)" | The backup comes from another version | Restore into the same version, then update |
| "Backup has no active admin; restoring it would lock everyone out" | The backup contains no usable administrator | Use another backup |
| "The backup could not be restored; nothing was changed" | The database rejected the data | Nothing was changed; check the server log by request id |
| The upload of a large backup fails at the proxy | Proxy size or time limits | Raise them, or use `pg_dump` |

## The demo

| Symptom | Cause | Fix |
|---|---|---|
| "The demo is already open in another tab" | Only one tab may use the in-browser database | Close the other tab and reload |
| The demo data is in a strange state | You changed it earlier; it persists in the browser | Press **Reset** in the demo bar |
| "Could not start" | The browser blocks IndexedDB or WebAssembly (some private-browsing modes do) | Use a normal window of a current browser, or clear the site's data |
| Invite or reset links do not open | The demo has no accounts | Expected; use a server installation |
| The browser console shows one `ErrnoError` (errno 44) on the very first visit | The in-browser database probes for an existing database before creating one | Harmless; the demo starts normally |

## Development checks

| Message | Fix |
|---|---|
| `docs/api/operations.json is stale — run "pnpm openapi"` | Run `pnpm openapi` after changing an operation |
| `check:secrets — … environment file present and NOT covered by .gitignore` | `.gitignore` no longer ignores `.env` / `.env.*`, so a local environment file could be committed. Restore those two lines. (A local `.env` itself is fine and is never opened by the check) |
| `check:licenses — THIRD_PARTY_LICENSES.md is missing or out of date` | Run `pnpm check:licenses --write` after changing dependencies |
| `check:docs — … missing counterpart` | Every guide needs both `x.md` and `x.ja.md` |
| `[test:postgres] "initdb" not found on PATH` | Install PostgreSQL 15 or newer, or set `GL_TEST_DATABASE_URL` and run `pnpm test` |

## Related documents

- [Installation](../guide/install.md)
- [Configuration](../guide/configuration.md)
- [Backup and restore](backup-restore.md)
- [Security model](../architecture/security.md)
