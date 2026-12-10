# ADR 0004 — App-managed accounts

## Context

Small teams install this app on a spare PC, a NAS or a free hosting tier. Signing in must work without an identity
provider, an organisation domain, an e-mail service or any other paid/external service, and the first administrator
must not be claimable by whoever reaches a freshly started server first.

## Decision

- **First administrator** requires a one-time **setup code** (10 Crockford-base32 characters ≈ 50 bits) that the server
  prints to its log (optionally also to `SETUP_CODE_FILE`). Only its SHA-256 is stored; it expires after 24 h; 10 wrong
  attempts lock it; issuing it is an owner-only database function; completing setup happens in one transaction that
  re-checks "no admin exists" and marks setup consumed forever.
- **Accounts** use a login ID (any e-mail-like or simple ID) and a password hashed with **scrypt** (N=2¹⁵, r=8, p=1,
  Node.js built-in, 32 MiB memory). Measured: ≈ 43 ms per hash on an Apple-silicon laptop (2026-12-02); small ARM boards
  will be several times slower — not benchmarked. OWASP currently recommends N=2¹⁷ for scrypt; raising `N` in
  `src/server/auth/crypto.ts` is safe at any time (existing hashes store their own parameters).
  Unknown IDs still run a scrypt verification (timing).
- **New members** join through **invitation links** (7 days, single use) created by an admin; the token is in the URL
  fragment (`/invite#…`), which browsers never send to servers or logs, and is removed from the address bar on load.
- **Password recovery**: admins create one-time reset links (24 h); operators can create one from the CLI
  (`pnpm admin:reset-link`) if the only admin is locked out.
- **Sessions**: 256-bit random tokens in an HttpOnly, SameSite=Lax cookie (Secure on HTTPS); only the hash is stored;
  sliding expiry (`SESSION_TTL_HOURS`); password change revokes the user's other sessions; disabling revokes all.
- **Brute force**: 10 failures per login ID in 15 minutes lock the ID; an in-memory per-client limiter slows bursts.
- **CSRF**: cookie-authenticated writes require `Origin` = the app's origin and `Content-Type: application/json`.

## Consequences

No e-mail is sent; links are handed over by the admin. SSO can be added later behind the same session table.
