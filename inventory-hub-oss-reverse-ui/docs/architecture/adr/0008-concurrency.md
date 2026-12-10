# ADR 0008 — Optimistic concurrency and idempotent creates

## Context

Several people edit the same session from phones and tablets with flaky Wi-Fi. Lost updates, double taps and retried
requests must never corrupt counts. Timestamp comparisons are fragile (clock skew, equal timestamps), and live
"is editing" indicators need a push channel that the simple deployment targets do not offer (ADR 0005).

## Decision

- Every mutable row has an integer `version` bumped by a trigger. Updates send `expectedVersion`; the SQL
  `WHERE id = $1 AND version = $2` changes nothing when stale, and the API answers `409 version_conflict` with the current
  row. The UI shows "theirs vs. mine" and lets the user load the latest or overwrite deliberately.
- Creating a line carries a client-generated `clientRequestId` (UUID) with a unique index per session. Retrying after a
  timeout, a lost response or a double tap returns the line created the first time (`replayed: true`) instead of a duplicate.
- Offline: the UI refuses to save and keeps the input on screen; nothing is queued for later (no hidden sync conflicts).
- No pessimistic locks or presence indicators in V1.

## Consequences

Verified by `tests/db/workflow-suite.ts` (concurrent writes, replays) and the browser scenario in docs/verification.
