# ADR 0005 — Near-real-time updates by polling a revision counter

## Context

Several people count at the same time and must see each other's entries. Websockets/SSE need long-lived connections
that many cheap hosts and serverless platforms handle poorly, and add an always-on component.

## Decision

Each count session has a `session_revisions.revision` counter, bumped by triggers on every line/session change.
Clients poll `GET /api/v1/sessions/:id/revision` every 4 s **only while the tab is visible and online**; when the number
changes they refetch the current screen. Writes are protected by optimistic concurrency (ADR 0008), so polling delay can
never cause lost updates.

## Consequences

- Pro: Works on every host, through proxies, with no extra service; one indexed single-row read per poll.
- Con: Changes appear after up to ~4 s. Load: 15 requests/minute = 900 requests/hour per open, visible tab
  (25 tabs ≈ 22,500 requests/hour; hidden tabs pause). Matters on hosts that bill per request.
