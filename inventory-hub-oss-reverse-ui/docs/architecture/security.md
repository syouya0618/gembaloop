# Security model

Report vulnerabilities as described in [SECURITY.md](../../SECURITY.md).

| Threat                                          | Mitigation                                                                                                                                                                       | Verified by                                                                                                                                       |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stranger claims the first admin on a new server | One-time setup code printed to the server log only, hashed, 24 h, 10 attempts, owner-only issue, single transaction, never again after success                                   | `tests/db/workflow-suite.ts` (wrong code, re-run → `setup_already_done`), browser scenario (API re-run → 410)                                     |
| IDOR / missing role check in server code        | RLS on every table + triggers; identity derived from the session token in the DB                                                                                                 | `tests/db/rls-and-rules.test.ts` (each role, direct SQL)                                                                                          |
| Privilege escalation (worker → admin)           | Strict zod objects (unknown keys rejected), trigger blocks role/status changes by non-admins, self-demotion blocked, last admin kept                                             | unit + db tests                                                                                                                                   |
| Editing after close/export, deleted sessions    | State triggers; exported is terminal; final export once                                                                                                                          | db tests, browser scenario                                                                                                                        |
| Lost updates / double submits                   | `version` OCC, `clientRequestId` idempotency                                                                                                                                     | db + browser scenario                                                                                                                             |
| CSRF                                            | SameSite=Lax cookie, required `Origin` match and `application/json` content type for writes                                                                                      | browser scenario (`text/plain` POST → 415)                                                                                                        |
| XSS                                             | React escaping, no raw HTML insertion (lint rule `noDangerouslySetInnerHtml`), strict CSP with per-request nonce, `object-src 'none'`, `frame-ancestors 'none'`                  | lint, header check                                                                                                                                |
| CSV / spreadsheet formula injection             | Every text cell starting with `= + - @ TAB CR` (also full-width) is prefixed with `'`                                                                                            | `tests/unit/domain.test.ts`                                                                                                                       |
| Brute-force sign-in                             | Per-ID lock after 10 failures / 15 min; rate limit per client behind a trusted proxy, otherwise per login ID plus a shared ceiling (see limitations); dummy hash for unknown IDs | db test (lockout), unit test (limiter)                                                                                                            |
| Secrets in client bundle / logs / audit         | Database URLs only in server env; logger masks sensitive keys; audit rejects secret-like keys; password hashes not selectable by the app role                                    | unit + db tests                                                                                                                                   |
| Token leakage via links                         | Invitation/reset tokens in URL fragment, removed from the address bar, single use, short expiry; only hashes stored                                                              | browser scenario                                                                                                                                  |
| Tampering with history                          | Append-only audit with hash chain; restore verifies the chain                                                                                                                    | db tests (tamper detection, modified backup)                                                                                                      |
| Edits racing close / final export               | Line and review writes hold a share lock on the session row until commit; the export locks it first (migration 0002)                                                             | trigger order checked by a db test; line write vs close: two row-lock tests, run on PostgreSQL 17 in CI; the export race is not tested separately |
| Former admins' links                            | Invitations and reset links created by an admin are revoked when that admin is disabled or demoted                                                                               | db test                                                                                                                                           |
| Oversized requests                              | JSON bodies are read with a byte counter (also without Content-Length); 64 KB default, larger only for CSV import                                                                | unit test                                                                                                                                         |
| Untrusted CSV files                             | 2 MB / 5,000 rows / 50 columns limits, preview before write, all-or-nothing default, no overwrite unless chosen                                                                  | unit tests                                                                                                                                        |
| Third-party calls from the browser              | `connect-src 'self'`; barcode WebAssembly served locally; no analytics                                                                                                           | CSP, browser network check (demo)                                                                                                                 |

## Configuration hardening checklist

- Serve over HTTPS (`PUBLIC_ORIGIN=https://…`); enables `Secure` cookies, HSTS and camera access.
- Use a dedicated runtime database role (Docker does this automatically).
- Keep backups encrypted/off-site; they contain password hashes.
- Set `TRUST_PROXY=true` only behind a proxy you control.
- Watch the audit log for `auth.access_denied` and `auth.login_failed`.

## Known limitations

- Session cookies are bearer tokens; shared tablets should sign out (Settings → Profile) or use a short `SESSION_TTL_HOURS`.
  Sessions slide (no absolute maximum) and the cookie has no `__Host-` prefix.
- The in-memory rate limiter is per process (the per-ID database lock is global). **Without a trusted reverse proxy the
  server cannot tell clients apart**: limits then apply per login ID plus one shared ceiling per endpoint, which an
  attacker can exhaust (temporary 429s for everyone). Put the app behind a proxy that you control and set
  `TRUST_PROXY=true`; the limiter then uses the rightmost `X-Forwarded-For` entry (exactly one trusted proxy hop —
  with a CDN in front of your proxy, configure the proxy to pass the real client address).
- Runtime database credentials are as powerful as an admin account (ADR 0002, trust boundary).
- With a runtime role, the backup endpoint and the setup code need the owner connection (`MIGRATION_DATABASE_URL`) in
  the web process environment.
- Audit chain: the hash covers the fields joined with `|` (an owner-level tamperer could move a `|` between two adjacent
  free-text fields), and there is no external anchor for the newest entry — deleting the newest rows is not detected.
  Keep backups off-site and compare the latest `chain_seq` with an older backup if tampering is suspected.
- Backup files are trusted input for restore: only the audit chain is verified, not roles or export snapshots.
- Viewers can see the names, roles and status of all users (user directory).
- Failed sign-ins with unknown login IDs are written to the server log, not the audit log (to keep the append-only
  audit log from growing without bound).
- No 2FA / SSO in V1.
