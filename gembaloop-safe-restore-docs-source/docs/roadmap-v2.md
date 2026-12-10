# V2 roadmap

[日本語](roadmap-v2.ja.md)

> **Nothing on this page is implemented.** V1 contains no AI feature and no sensor input, and no V1 screen suggests otherwise. What exists today is a set of interface declarations in [`src/core/adapters-v2.ts`](../src/core/adapters-v2.ts) and the decision record [ADR 0008](adr/0008-v2-ai-iot-adapters.md).

Two extensions are adopted for a later version: AI assistance for improvement work, and input from sensors and other IoT devices. This page describes their intended contracts at a high level so that V1 does not have to be reshaped to receive them.

## Principles

| Principle | Meaning |
|---|---|
| Optional, off by default | Without configuration, the application behaves exactly as V1 and shows nothing about these features — no disabled button, no "coming soon" |
| No required cloud or paid service | The operator supplies their own API key or points at a local model. No key ships with the software |
| A person decides | AI output and sensor rules only *propose*. A record is created only when a person confirms |
| Same safety model | Per-device or per-key credentials are shown once, stored hashed or encrypted, revocable and audited, as provider tokens are in V1 |
| Same code path as the demo | New behaviour goes through the operation registry, with a mock adapter in `/demo` |

## AI assistance for improvements

**Intended uses**

- Summarise the findings of a period or a zone.
- Suggest corrective actions for a finding.
- Explain a trend shown in a report.

**Intended contract** (`AiAssistant`)

| Aspect | Design |
|---|---|
| Configuration | `isConfigured()` is false until the operator provides a key or endpoint. While false, the UI shows nothing |
| Input | A minimal, permission-filtered context: zone code and name; findings as title, category, priority, date and a recurrence flag; an optional period. No names. No photos unless explicitly enabled |
| Output | A suggestion with a stable id, text, proposed actions (title, category, priority) and a label saying what produced it |
| Effect | None by itself. Proposed actions become improvements only when a person accepts or edits them |
| Audit | Each decision — accepted, edited or rejected — is recorded with who, when and which improvements resulted |
| Failure | The adapter enforces its own timeout and never exposes provider internals. A failure must not block normal work |

## IoT and sensors

**Intended uses**

- Receive measurements (for example a temperature or a pressure) for a zone or a piece of equipment.
- Propose a finding when readings stay out of range.

**Intended contract** (`SensorIngest`, `SensorDeviceAuth`, `SensorRule`)

| Aspect | Design |
|---|---|
| Authentication | One secret per device, shown once at registration, stored hashed, revocable |
| Event | A per-device unique `eventId`, device id, measurement time (UTC), metric, value, unit and a monotonic `sequence` number. The server also records when it received the event |
| Retry | A resent event with a known id is reported as a duplicate and ignored |
| Gaps | Because sequence numbers are monotonic per device, missing events after an outage are detectable and can be requested again |
| Batches | The response lists which events were stored and which were duplicates. A single event is never applied partially |
| From reading to finding | A rule (zone, metric, minimum / maximum, number of consecutive out-of-range readings) *proposes* a finding. A person confirms it, as with a checklist NG item |

## What V1 already provides for this

- An operation registry where new operations automatically exist in the demo.
- Forward-only migrations for new tables.
- Hashed, revocable tokens with expiry and audit (used today for provider tokens and signage displays).
- A person-confirmed loop from finding to improvement, with deduplication and recurrence links.
- Adapter ports (`Env`) that keep environment-specific code out of the core.

## Open questions before implementation

- Which metrics and devices to support first, and whether ingestion is push (device to server) or pull.
- How long raw readings are kept, and how they are included in backups.
- Which data may be sent to an external AI provider, and how the operator consents.
- How a mock adapter in the demo should behave so that it is clearly a mock.

The interfaces are a design and may change. When they do, ADR 0008 should be superseded by a new record.

## Not part of this roadmap

The following gaps are documented for V1 but are **not** committed work: push notifications, an S3-compatible photo store, two-factor authentication, an administrator recovery command, and deep links into specific Inventory Hub records (which would require a change to the shared contract).

## Related documents

- [ADR 0008 — AI assistance and IoT as optional V2 adapters](adr/0008-v2-ai-iot-adapters.md)
- [Architecture overview](architecture/overview.md)
