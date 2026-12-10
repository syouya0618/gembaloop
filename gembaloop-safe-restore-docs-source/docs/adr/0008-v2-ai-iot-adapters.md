# ADR 0008 — AI assistance and IoT as optional V2 adapters

> **日本語要約:** AI による改善支援と IoT（センサー）連携は、V2 のロードマップとして採用済みですが、V1 では**実装していません**。V1 にあるのは、将来追加するためのアダプターのインターフェース定義（`src/core/adapters-v2.ts`）とこの ADR だけで、V1 の画面にこれらの機能があるかのように見せる表示は一切ありません。将来の原則は、いずれも任意で既定は無効であること、AI の出力は人が確認する「提案」に限ること、API キーは運用者が用意すること、センサーのイベントは端末ごとに認証し、重複に強く、再送できることです。

- Status: Accepted as a design. **Nothing in this record is implemented or wired into V1.**
- Scope: `src/core/adapters-v2.ts` (type declarations only), [V2 roadmap](../roadmap-v2.md)

## Context

Two extensions are planned after V1: AI help for improvement work (summarising findings, suggesting actions, explaining trends) and input from sensors or other IoT devices. Both must fit a product whose baseline is "runs on your own PC, no required cloud, no required AI". A UI element that looks functional but is not would mislead users, so V1 must not contain one.

Deciding the shape of the extension points now keeps V1's data model and operation registry from needing a redesign later.

## Decision

1. **V1 contains interfaces only.** `src/core/adapters-v2.ts` declares types. No operation, route, table, setting or screen refers to them.
2. **Optional and off by default.** With no adapter configured, V1 behaviour is unchanged and the UI shows nothing: no disabled button, no teaser.

**AI assistance (`AiAssistant`)**

3. The operator supplies their own API key or local model endpoint. No key ships with the software and no provider is contacted unless configured.
4. The adapter receives a minimal, permission-filtered context: zone code and name, and findings as title, category, priority, date and recurrence flag. No names, and no photos unless explicitly enabled.
5. Output is a **suggestion**: text and proposed actions, labelled with what produced it. It never writes a record. A person accepts, edits or rejects it, and that decision is recorded (`AiDecisionRecord`).
6. The adapter enforces its own timeout and never exposes provider internals to callers.

**IoT / sensors (`SensorIngest`)**

7. Each device authenticates with its own secret: shown once at registration, stored hashed, revocable — the same handling as provider tokens in V1.
8. Events carry a per-device unique id and a monotonic sequence number. Resent events are detected as duplicates and ignored; gaps after an outage are detectable and can be re-requested.
9. A batch reports which events were stored and which were duplicates; a single event is never applied partially.
10. A reading becomes a finding only through a rule (`SensorRule`: range plus a number of consecutive out-of-range readings) that **proposes** it; a person confirms, as with a checklist NG item.

## Consequences

- V2 can be added as new operations, tables (through new migrations) and screens without changing V1 contracts.
- The interfaces are a design, not a tested API. They may change before implementation; when they do, this record should be superseded.
- Documentation and UI must keep saying that AI and IoT are not part of V1.
- Any V2 implementation must go through the operation registry so that the demo stays equivalent (ADR 0001), with a mock adapter in the demo.

## Alternatives considered

- **Ship a built-in AI feature in V1.** Rejected: it would require an external service or a bundled model, contrary to the baseline, and could not be verified in time.
- **Leave V2 entirely undesigned.** Rejected: confirmation, audit, device authentication and duplicate handling affect the data model and are cheaper to plan now.
- **Show "coming soon" placeholders.** Rejected: users would reasonably believe the feature exists.
