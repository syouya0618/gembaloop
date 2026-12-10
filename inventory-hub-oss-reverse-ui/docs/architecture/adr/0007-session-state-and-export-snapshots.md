# ADR 0007 — Session state machine and immutable export snapshots

## Context

Count results are handed over to accounting or a stock system. If numbers can still change after they were handed over,
nobody can tell which version is the official one, so an exported session must stay exactly as it was exported. The
app must not require a spreadsheet service or any other external service to produce the hand-over file.

## Decision

```
active ──close──▶ closed ──final export──▶ exported (terminal, read-only for everyone)
   ▲                 │
   └────reopen───────┘
any state ──soft delete──▶ deleted ──restore (within retention)──▶ previous state
deleted older than retention ──purge (admin / CLI)──▶ gone
```

- **Final export** stores an immutable JSON **snapshot** of all live lines (with a SHA-256 of its canonical JSON) and moves
  the session to `exported` in the same transaction. CSV (with or without BOM, ja/en headers) and JSON files are rendered
  from the snapshot on every download, so re-downloads are byte-identical. A database trigger blocks any UPDATE of
  snapshots; the digest is verified before each download.
- **Draft exports** (admins, while active/closed) are for checking; they do not change the state.
- Exported sessions cannot be reopened. To correct mistakes after a final export, create a new session (the snapshot stays
  as the record of what was handed over).
- Closing with lines still "not counted" requires an explicit acknowledgement (UI checkbox + API flag).
- Who may do what is defined once in `src/domain/permissions.ts` and enforced again by triggers.

## Consequences

Exports are reproducible evidence. Spreadsheet integration can be built on top of the JSON format
(docs/architecture/export-format.md) without making it a dependency.
