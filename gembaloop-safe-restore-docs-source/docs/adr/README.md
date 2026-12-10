# Architecture decision records

> **日本語要約:** このディレクトリには、GembaLoop の主要な設計判断を 1 件 1 ファイルで記録しています。各 ADR は英語で書かれ、冒頭に日本語の要約があります。判断を変えるときは既存の ADR を書き換えず、新しい番号の ADR を追加して、古いほうの Status を「Superseded」にしてください。

Each record states the context, the decision and its consequences. Records are written in English with a short Japanese summary at the top.

| No. | Title | Status |
|---|---|---|
| [0001](0001-shared-ops-registry-and-demo-parity.md) | One operation registry shared by the server and the in-browser demo | Accepted |
| [0002](0002-postgres-rls-and-roles.md) | PostgreSQL row-level security with a restricted application role | Accepted |
| [0003](0003-inline-bilingual-strings.md) | Inline bilingual strings instead of translation files | Accepted |
| [0004](0004-auth-sessions-csrf.md) | Built-in accounts, database sessions and double CSRF protection | Accepted |
| [0005](0005-open-factory-link-integration.md) | Read-only integration through the shared Open Factory Link contract | Accepted (both reads verified with the matching reverse-panel build; older R4 is one-way) |
| [0006](0006-offline-outbox-not-sync.md) | A small offline outbox, not offline sync | Accepted |
| [0007](0007-photos-private-storage.md) | Photos are re-encoded and stored privately | Accepted |
| [0008](0008-v2-ai-iot-adapters.md) | AI assistance and IoT as optional V2 adapters | Accepted (design only) |

## Adding a record

1. Copy the structure of an existing record: Japanese summary, Status, Context, Decision, Consequences, Alternatives considered.
2. Use the next free number and a short kebab-case file name.
3. Do not rewrite an accepted record to change a decision. Add a new record and mark the old one as superseded.
4. Add the record to the table above and run `pnpm check:docs`.
