# Security model

[日本語](security.ja.md)

This page describes how GembaLoop protects data, with pointers to the code. To report a vulnerability, see [SECURITY.md](../../SECURITY.md).

## Assumptions

- GembaLoop is self-hosted by one organisation, normally on its own network. The operator of the host is trusted.
- Users are separated by role (admin, leader, worker, viewer) and, optionally, by team-restricted zones.
- No third-party service receives data: there is no e-mail, push, analytics, CDN or external AI call. The only outbound traffic is the optional, administrator-configured Inventory Hub integration.
- An independent, read-only security review of the code was carried out on 2026-12-07. Its findings were fixed, with regression tests in `tests/integration/regressions.test.ts`. This is not an external audit or a penetration test; neither has been done.

## Authentication

Implementation: [`src/server/auth.ts`](../../src/server/auth.ts).

| Topic | Behaviour |
|---|---|
| First administrator | Created at `/setup` with a one-time setup code. The code is printed to the server log (or taken from `GL_SETUP_CODE`); only its hash is stored. A new code is issued at every start until setup is complete |
| Passwords | 10 to 200 characters, hashed with scrypt (N=32768, r=8, p=1) and a random salt. Verification is constant-time, and an unknown login costs the same work as a wrong password |
| Sessions | A 256-bit random token in the `gl_session` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` on https). The database stores only its SHA-256. Sessions last 14 days from the last activity |
| Disabled accounts | Every request re-checks that the account is active, so disabling takes effect on the next request |
| Password change / reset | Signs out the user's other sessions (change) or all of them (reset) |
| Invite and reset links | Created by an administrator and handed over directly; there is no e-mail service. Invite links last 7 days, reset links 24 hours. Single use, stored as a hash. Issuing a new link for a user revokes all of that user's earlier links |
| Self-registration | Off by default. When on, it creates a *pending viewer* that cannot sign in until an administrator approves it. The form answers the same whether or not the login exists |
| Lockout | 8 consecutive wrong passwords lock the account for 15 minutes |

There is no two-factor authentication and no single sign-on in V1.

## CSRF and cross-origin requests

Implementation: [`src/server/http.ts`](../../src/server/http.ts).

State-changing requests must pass three checks:

1. The session cookie is `SameSite=Lax`.
2. The request must be same-origin: `Sec-Fetch-Site` must be `same-origin` or `none`, and an `Origin` header, when present, must match the configured public origin or the request host.
3. The request must carry `X-GL-CSRF`, an HMAC of the session token keyed with `GL_SECRET_KEY`, compared in constant time.

All application operations, including read-only ones, go through `POST` and require the token. The API sends no CORS headers, so other origins cannot read responses.

## Authorisation

Three layers, each sufficient to refuse a request on its own:

1. **Operation roles.** Each operation lists the roles allowed to call it ([`src/core/ops`](../../src/core/ops/index.ts)).
2. **Business rules.** Ownership and state rules inside the operation: for example a worker may edit only improvements they reported, own, or that are unassigned ([`src/core/domain/rules.ts`](../../src/core/domain/rules.ts)).
3. **Row-level security.** Every request transaction runs as the restricted database role `gl_app` with the caller's id and role in transaction-local settings. Policies decide which rows are visible and writable. See [Database](database.md#row-level-security).

The application's database login cannot run DDL, cannot truncate tables, and cannot update or delete audit and history rows.

## Input handling

- Every operation input is a strict Zod schema; unknown properties are rejected.
- JSON bodies are limited to 1 MiB (4096 bytes for the authentication endpoints). The limit is enforced while the body is being read, so a body without a declared length is cut off as soon as it exceeds the limit. Photo uploads must declare `Content-Length`.
- SQL uses bound parameters throughout. The helper that builds `INSERT`/`UPDATE` statements accepts only identifier-shaped column names.
- User search text is escaped before it is used in `LIKE` patterns.
- CSV exports prefix cells that start with `=`, `+`, `-`, `@`, tab or carriage return with an apostrophe, so spreadsheet applications do not run them as formulas.

## Browser hardening

Implementation: [`src/proxy.ts`](../../src/proxy.ts).

- A per-request Content-Security-Policy with a script nonce and `'strict-dynamic'`; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy` allowing only the camera for the app itself, and `Strict-Transport-Security` on https.
- `X-Robots-Tag: noindex, nofollow` and a `robots.txt`, because a self-hosted tool should stay out of search indexes.

Known compromises: `style-src` allows inline styles, and `script-src` allows `'wasm-unsafe-eval'` because the in-browser demo database is WebAssembly.

## Photos

Implementation: [`src/core/ops/records.ts`](../../src/core/ops/records.ts), [`src/server/adapters.ts`](../../src/server/adapters.ts).

- The type is taken from the file's magic bytes. The declared MIME type and the file name are ignored. JPEG, PNG and WebP are accepted, up to 10 MB.
- Every image is decoded with a pixel limit, rotated according to its EXIF orientation, scaled to at most 2000 px on the long edge, and re-encoded. Re-encoding drops EXIF data, including GPS coordinates.
- Files are stored under `GL_DATA_DIR/blobs` with generated names (or in the database). That directory is never served directly.
- Photos are delivered only through `GET /api/v1/attachments/{id}`, which requires a session and lets row-level security decide whether the caller may see the photo's zone. The response is sandboxed with its own CSP and sent as `Cache-Control: private, no-store`, so no new copy is left in a browser or proxy cache: after a photo is deleted, or the caller loses access to its zone, the next request gets `404`. The server cannot recall a copy that a browser stored before, or one a person saved or photographed.
- When an improvement is moved to another zone, its photos move with it, so they follow the new zone's access rules.
- Files are deleted only after the database transaction has committed, so a rolled-back request never loses a file.
- Signage displays cannot read photos at all.

## Secrets

| Secret | Protection |
|---|---|
| `GL_SECRET_KEY` | Environment only. Used for CSRF tokens and to encrypt the Inventory Hub token |
| Inventory Hub token (consumer side) | Encrypted at rest with AES-256-GCM. Never returned to a browser, written to a log or placed in a URL |
| Provider tokens (`glp_…`), invite / reset tokens, session tokens, display tokens | 256-bit random values; only a SHA-256 hash is stored; shown once |
| Setup code and display pairing code | Short codes meant to be typed by a person; only a hash is stored. They are protected by expiry (30 days / 10 minutes), single use and rate limits |

Server logs are one-line JSON without request bodies. Unexpected errors are logged with a request id and returned to the client as a generic `INTERNAL` error.

`pnpm check:secrets` scans the source tree for things that look like credentials or environment files.

## Rate limits

Counters are stored in the database (`gl.rate_limits`), so they survive restarts.

| Scope | Limit |
|---|---|
| Each signed-in user, all API requests | 900 per minute |
| Unauthenticated authentication actions, per client and action | 30 per 5 minutes |
| Login attempts per login name | 10 per 5 minutes |
| Password changes per user | 8 per 10 minutes |
| Photo uploads per user | 60 per 10 minutes |
| Backup requests per administrator | 20 per 10 minutes |
| Display pairing attempts per client | 10 per 10 minutes |
| Board requests per paired display | 30 per minute |
| Open Factory Link requests per provider token | 120 per minute |

"Per client" uses the **last** `X-Forwarded-For` entry when `GL_TRUST_PROXY=1`: that is the address your own proxy appended, whereas anything to its left was supplied by the client. Without a trusted proxy all unauthenticated clients share one counter, which is safe but means one noisy client can temporarily block sign-in for everyone.

## Audit log

Every mutation is recorded in `gl.audit_log` in the same transaction as the change: actor, role, operation name, target and request id. Sign-ins, failed sign-ins, password changes, backup and restore, data exports and provider API reads are recorded as well. The application role can insert into the table but cannot update or delete; only administrators can read it (Settings → Audit log).

## Signage displays

A display is paired with an 8-character code that an administrator issues; the code is valid for 10 minutes and usable once. The display then holds a device cookie, not a user session. Its requests run in the read-only `kiosk` database role. That role has no access to photos, checklist answers and corrections, task histories, improvement histories or external references, and can read names only when the organisation enables that. An administrator can revoke a display at any time.

## QR labels

A label encodes only `{GL_PUBLIC_ORIGIN}/q/{code}`. The code is a public identifier, not a credential: scanning it leads to the sign-in page, and zone permissions apply as usual.

## Integration

The Inventory Hub integration is off unless the operator lists the peer origin in `GL_INTEGRATION_ORIGINS`. Outbound requests are GET only and are guarded against server-side request forgery: private addresses need an explicit host allow-list entry, and link-local and cloud-metadata addresses are refused in every case. Inbound requests use hashed bearer tokens and a dedicated database role that sees only explicitly shared improvements and their references. Details: [Inventory Hub integration](../integration/inventory-hub.md).

## Offline data on devices

- The service worker ([`public/sw.js`](../../public/sw.js)) caches only static build assets, icons and the data-free app shell. It never caches API responses or photos.
- Work queued while offline (three operations only) and checklist drafts live in the browser's local storage until sent.
- Every queued record stores the id of the user who recorded it. Only that user sees it and sends it. If someone else signs in on the same device first, the record waits; it is shown to them only as a count and is never submitted under their name.
- Signing out with unsent records shows a warning, and the button states how many records will be discarded. Signing out then deletes that user's queued records, all local checklist drafts and all caches, and the server sends `Clear-Site-Data`. Records parked by other users stay until those users return.

## The demo

`/demo` runs entirely in the browser with synthetic data. It makes no API calls, uses no real credentials, and its integration is a mock. See [ADR 0001](../adr/0001-shared-ops-registry-and-demo-parity.md).

## Known limitations and accepted trade-offs

- **Login probing and deliberate lockout.** A locked account answers `429` while an unknown login answers `401`, so someone who can reach the login page can tell whether a login exists, and can lock a known account for 15 minutes by guessing wrong eight times. This was chosen for usability on small sites, where a clear "locked, try later" message matters more. It is mitigated by the per-login and per-client rate limits, and an administrator can lift a lock with a reset link.
- **Integration fetches run inside the request's database transaction.** While GembaLoop waits for Inventory Hub, the request holds a database connection. The wait is bounded by the 5-second timeout, and after a failed fetch the peer is not contacted again for 60 seconds.
- **No two-factor authentication, no single sign-on.**
- **Shared rate-limit allowance without a trusted proxy** (see [Rate limits](#rate-limits)).
- **`style-src` allows inline styles** (see [Browser hardening](#browser-hardening)).
- **No external audit or penetration test.**

## Operator checklist

- [ ] `GL_SECRET_KEY` and both database passwords are random, unique to this installation and not committed anywhere.
- [ ] The app is reachable only through TLS from other devices, and `GL_PUBLIC_ORIGIN` is the https URL.
- [ ] `GL_TRUST_PROXY=1` is set only when every request passes through your own reverse proxy.
- [ ] The database owner role is a superuser or has `BYPASSRLS` (the server refuses to start otherwise), and the app connects as the restricted `gemba_app` role.
- [ ] `GL_DB=pglite`, `GL_SEED_SAMPLE` and `GL_ALLOW_LOOPBACK_HTTP` are **not** set.
- [ ] Self-registration is off unless you need it, and pending accounts are reviewed.
- [ ] Backups are taken, stored as secrets, and a restore has been rehearsed.
- [ ] Leavers are disabled promptly; unused provider tokens and displays are revoked.
- [ ] The host, Docker images and this application are kept up to date.

## Related documents

- [Architecture overview](overview.md)
- [Database](database.md)
- [HTTP API](api.md)
- [ADR 0002](../adr/0002-postgres-rls-and-roles.md), [ADR 0004](../adr/0004-auth-sessions-csrf.md), [ADR 0007](../adr/0007-photos-private-storage.md)
