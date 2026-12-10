/**
 * V2 extension points (design only — NOT wired into V1, and nothing in the V1 UI refers to them).
 * See docs/adr/0008-v2-ai-iot-adapters.md and docs/roadmap-v2.md.
 *
 * Principles fixed now so that V2 can be added without reshaping V1:
 *  - both adapters are optional and off by default; V1 behaviour must not change when they are absent
 *  - AI output is always a *suggestion* a person confirms; it never writes records by itself
 *  - the operator supplies their own API key / local model endpoint; no key ships with the software
 *  - sensor events are authenticated per device, idempotent (duplicate-safe) and replayable after an outage
 */
import type { Day } from './domain/dates';
import type { Category, Priority } from './domain/rules';

// ------------------------------------------------------------------ AI improvement assistance
export interface AiSuggestionRequest {
  /** What the person is looking at. Only text the caller is allowed to read; never photos unless explicitly enabled. */
  kind: 'summarize_findings' | 'suggest_actions' | 'trend_explanation';
  locale: 'ja' | 'en';
  /** Minimal, already permission-filtered context. No names, no free-text beyond what is listed here. */
  context: {
    zone?: { code: string; name: string };
    findings: { title: string; category: Category; priority: Priority; createdOn: Day; recurrence: boolean }[];
    periodFrom?: Day;
    periodTo?: Day;
  };
}

export interface AiSuggestion {
  /** Stable id so the confirmation can be audited and a retry returns the same suggestion. */
  id: string;
  text: string;
  /** Proposed, never applied automatically. */
  proposedActions: { title: string; category: Category; priority: Priority }[];
  /** Shown next to every suggestion: which provider / model produced it. */
  producedBy: string;
}

export interface AiAssistant {
  /** False when no key / endpoint is configured: the UI then shows nothing at all (no disabled teaser). */
  isConfigured(): boolean;
  /** Must enforce its own timeout and never throw provider internals to the caller. */
  suggest(request: AiSuggestionRequest, opts: { requestId: string; signal?: AbortSignal }): Promise<AiSuggestion>;
}

/** Recorded when a person accepts / edits / rejects a suggestion (who, when, what was changed). */
export interface AiDecisionRecord {
  suggestionId: string;
  decision: 'accepted' | 'edited' | 'rejected';
  decidedBy: string;
  decidedAt: string;
  resultingImprovementIds: string[];
}

// ------------------------------------------------------------------ IoT / sensors
export interface SensorEvent {
  /** Unique per device. A resent event with the same id must be ignored (duplicate detection). */
  eventId: string;
  deviceId: string;
  /** ISO 8601 UTC, measured on the device. The server also records its own receive time. */
  measuredAt: string;
  metric: string;
  value: number;
  unit: string;
  /** Monotonic per device, so gaps after an outage are detectable and can be re-requested. */
  sequence: number;
}

export interface SensorDeviceAuth {
  deviceId: string;
  /** Per-device secret, shown once on registration, stored hashed, revocable — same handling as API tokens in V1. */
  verify(presentedToken: string): Promise<boolean>;
}

export interface SensorIngest {
  /** Accepts a batch; returns which events were stored and which were duplicates. Never partially applies one event. */
  ingest(auth: SensorDeviceAuth, events: SensorEvent[]): Promise<{ stored: string[]; duplicates: string[]; lastSequence: number }>;
}

/** How a reading may become a finding: a rule proposes it, a person confirms it (same loop as a checklist NG). */
export interface SensorRule {
  id: string;
  zoneId: string;
  metric: string;
  min?: number;
  max?: number;
  /** Consecutive out-of-range readings required before a finding is proposed (debounce). */
  consecutive: number;
}
