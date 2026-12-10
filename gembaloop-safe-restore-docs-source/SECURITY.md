# Security policy

GembaLoop is self-hosted software. This page covers how to report a vulnerability, which versions receive fixes, and what operators are responsible for. The technical description of the protections is in the [security model](docs/architecture/security.md) ([日本語](docs/architecture/security.ja.md)).

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x (current, unreleased) | Yes — fixes go to the latest code |
| Anything older | No |

There is no long-term-support branch. Fixes are made on the latest version only.

## Reporting a vulnerability

Please report privately. **Do not open a public issue for a security problem.**

1. Use the *private vulnerability reporting* (security advisory) feature of the platform that hosts this repository. It opens a confidential report visible only to the maintainers.
2. Include:
   - the version or commit you tested;
   - how the installation was run (Docker Compose, Node.js, database version);
   - what an attacker needs (role, network position) and what they gain;
   - steps to reproduce, with synthetic data only.
3. Do not include real personal data, real credentials or data from a production installation.

No e-mail address is published for reports. If the hosting platform offers no private reporting feature for this repository, ask the maintainers through a public issue for a private channel **without** describing the problem.

What to expect: maintainers are volunteers, and no response time is guaranteed. A confirmed problem is fixed in the latest version and noted in the [changelog](CHANGELOG.md). Please allow time for a fix before publishing details.

## Scope

In scope:

- Bypassing authentication, CSRF protection, role checks, zone / team restrictions or row-level security.
- Reading photos, exports, backups or audit data without the required role.
- Server-side request forgery through the integration, or leaking the stored integration token.
- Stored or reflected cross-site scripting; escaping the Content-Security-Policy.
- Reading or altering data through the signage (kiosk) or Open Factory Link provider credentials beyond what they are meant to see.
- Formula injection through CSV exports.

Out of scope:

- Installations that use the development profile (`GL_DB=pglite`, which runs with a fixed public key; `GL_SEED_SAMPLE=1`; `GL_ALLOW_LOOPBACK_HTTP=1`) or the public sample password. That profile is documented as unsafe for real data.
- The documented trade-offs listed under [Known limitations and accepted trade-offs](#known-limitations-and-accepted-trade-offs).
- The in-browser demo (`/demo`): it holds only synthetic data on the visitor's own device.
- Attacks that require control of the host, the database owner account or the `.env` file.
- Denial of service by a signed-in user within the documented rate limits.
- Missing features that are documented as absent, such as two-factor authentication.

## Security model in brief

- **Accounts.** A one-time setup code creates the first administrator. Further accounts are created by invite link; passwords are reset by link. Both are issued by an administrator and handed over directly; issuing a new link revokes the earlier ones. Passwords are hashed with scrypt. Repeated failures lock an account for 15 minutes.
- **Sessions and CSRF.** Random session tokens in an `HttpOnly`, `SameSite=Lax` cookie (also `Secure` on https); only a hash is stored. State-changing requests must be same-origin and carry a per-session CSRF token.
- **Authorisation.** Roles (admin, leader, worker, viewer) and team-restricted zones are checked by the application and enforced again by PostgreSQL row-level security. Requests run as a database role without DDL rights.
- **Data handling.** Strict input validation, parameterised SQL, a nonce-based Content-Security-Policy, private photo storage with re-encoding that removes EXIF and GPS data, and CSV exports protected against formula injection.
- **Audit.** Every change, export, backup and authentication event is written to an append-only audit log.
- **Integration.** Off by default. Outbound requests go only to origins allow-listed by the server operator and are guarded against server-side request forgery. Inbound access uses hashed, revocable bearer tokens with a database role that sees only explicitly shared data.
- **Shared devices.** Records waiting to be sent are tied to the user who recorded them and are never submitted under another user's name. Signage displays use a read-only database role that cannot read photos, checklist answers or histories.
- **No third parties.** The application contacts no external service unless the operator configures the integration.

An independent, read-only security review of the code was carried out on 2026-12-07; its findings were fixed and are covered by regression tests (`tests/integration/regressions.test.ts`). No external audit or penetration test has been done.

## Known limitations and accepted trade-offs

These are documented behaviours, not open vulnerabilities. Reports that only restate them are out of scope.

- **Login probing and deliberate lockout.** A locked account answers `429` while an unknown login answers `401`. Someone who can reach the login page can therefore tell whether a login exists, and can lock a known account for 15 minutes by guessing wrong eight times. A clear "locked" answer was preferred for small sites. Per-login and per-client rate limits bound the abuse, and an administrator can lift a lock with a reset link.
- **Integration fetches run inside the request's database transaction.** A request waiting for Inventory Hub holds a database connection, bounded by a 5-second timeout and a 60-second pause after a failure.
- **One shared rate-limit allowance for unauthenticated clients** when no trusted reverse proxy is configured.
- **No two-factor authentication, no single sign-on, no administrator recovery command.**
- **Inline styles are allowed** by the Content-Security-Policy (`style-src`).

## Operator responsibilities

The software cannot protect an installation that is configured unsafely. As the operator you are responsible for:

- [ ] Generating strong, unique values for `GL_SECRET_KEY` and both database passwords, and keeping `.env` out of version control.
- [ ] Serving the app over TLS to any device other than the host, and setting `GL_PUBLIC_ORIGIN` to that https address.
- [ ] Setting `GL_TRUST_PROXY=1` only behind a reverse proxy you control.
- [ ] Running the database with an owner role that is a superuser or has `BYPASSRLS` (the server refuses to start otherwise), and letting the app connect as the restricted role (the Docker Compose stack does this).
- [ ] Never using `GL_DB=pglite`, `GL_SEED_SAMPLE` or `GL_ALLOW_LOOPBACK_HTTP` in production.
- [ ] Not exposing the app directly to the internet unless you understand and accept the risk.
- [ ] Treating backup files as secrets (they contain password hashes and the encrypted integration token), and rehearsing a restore.
- [ ] Disabling accounts of people who leave, and revoking unused integration tokens and signage displays.
- [ ] Keeping the host, the container images and this application up to date.

The full checklist with explanations is in the [security model](docs/architecture/security.md#operator-checklist).
