# Architecture Decision Records

Short records of decisions that shape the code. Format: context → decision → consequences.
Status of all records: **accepted (V1, 2026-12-02)** unless noted.

| #                                                  | Decision                                                                          |
| -------------------------------------------------- | --------------------------------------------------------------------------------- |
| [0001](0001-plain-postgresql.md)                   | Plain PostgreSQL (any provider) instead of the Supabase platform stack            |
| [0002](0002-authorization-in-the-database.md)      | Authorization enforced in the database (RLS + session-token context + triggers)   |
| [0003](0003-embedded-pglite.md)                    | Embedded PGlite driver for zero-install use and for tests                         |
| [0004](0004-accounts-and-sign-in.md)               | App-managed accounts: setup code, invitations, scrypt; no OAuth/e-mail dependency |
| [0005](0005-near-real-time-by-polling.md)          | Near-real-time updates by polling a revision counter                              |
| [0006](0006-design-tokens.md)                      | Design tokens + hand-written CSS (no Tailwind/shadcn); accessibility adjustments  |
| [0007](0007-session-state-and-export-snapshots.md) | Session state machine; immutable export snapshots (CSV / JSON)                    |
| [0008](0008-concurrency.md)                        | Optimistic concurrency (version) and idempotent creates; no locks/presence        |
| [0009](0009-quantities.md)                         | Integer quantities; NULL = not counted, 0 = counted zero                          |
| [0010](0010-tamper-evident-audit-log.md)           | Append-only, hash-chained audit log                                               |
| [0011](0011-browser-only-demo.md)                  | Demo mode runs entirely in the browser                                            |
| [0012](0012-barcodes-without-ocr.md)               | Barcodes in the browser (native or self-hosted zxing-wasm); no cloud OCR          |
| [0013](0013-single-organisation.md)                | One organisation per installation; no departments in V1                           |
| [0014](0014-open-factory-inventory-provider.md)    | Proposed scoped read-only Open Factory Link inventory provider                    |
