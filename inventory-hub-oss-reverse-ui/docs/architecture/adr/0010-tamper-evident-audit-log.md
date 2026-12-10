# ADR 0010 — Append-only, hash-chained audit log

## Decision

- `audit_events` accepts rows only through `ih_audit()`, which stamps the actor from the session token (callers cannot
  forge who did something) and rejects details containing keys like password/token/secret/hash/cookie.
- Triggers block UPDATE, DELETE and TRUNCATE for every role.
- Each row stores `prev_hash` and `hash = SHA-256(prev_hash ‖ canonical row)` with a gap-free `chain_seq` assigned under
  an advisory lock (chain order = commit order). `verify_audit_chain()` (Audit log → _Verify integrity_) recomputes it.
- Authorization denials (`auth.access_denied`), sign-ins/failures, every change of lines, sessions, masters, users,
  imports, exports, downloads and backups are recorded.

## Consequences

A database superuser can still disable triggers, but cannot change history without breaking the chain from that row
on; restore refuses backups whose chain does not verify (tested). Serialised appends cost a few ms per write.
