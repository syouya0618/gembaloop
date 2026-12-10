import { z } from 'zod';

// ------------------------------------------------------------------ roles
export const ROLES = ['admin', 'leader', 'worker', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export interface Actor {
  id: string;
  role: Role;
  name: string;
}

const RANK: Record<Role, number> = { viewer: 0, worker: 1, leader: 2, admin: 3 };
export const atLeast = (role: Role, min: Role): boolean => RANK[role] >= RANK[min];

/** What each role may do. Used by the ops layer (server and demo alike) and mirrored by RLS as defence in depth. */
export const can = {
  record: (a: Actor) => atLeast(a.role, 'worker'),
  manageWork: (a: Actor) => atLeast(a.role, 'leader'),
  administer: (a: Actor) => a.role === 'admin',
  seeNames: (a: Actor) => atLeast(a.role, 'leader'),
};

// ------------------------------------------------------------------ improvements
export const IMPROVEMENT_STATUSES = ['open', 'in_progress', 'review', 'done'] as const;
export type ImprovementStatus = (typeof IMPROVEMENT_STATUSES)[number];
export const PRIORITIES = ['low', 'medium', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const CATEGORIES = ['5s', 'safety', 'quality', 'efficiency', 'environment', 'equipment', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

const TRANSITIONS: Record<ImprovementStatus, ImprovementStatus[]> = {
  open: ['in_progress'],
  in_progress: ['review', 'open'],
  review: ['done', 'in_progress'],
  done: ['in_progress'],
};

export const nextStatuses = (s: ImprovementStatus): ImprovementStatus[] => TRANSITIONS[s];

export interface TransitionInput {
  from: ImprovementStatus;
  to: ImprovementStatus;
  actor: Actor;
  assigneeId: string | null;
  reviewerSeparation: boolean;
  actionTaken: string;
}

export type TransitionCheck = { ok: true; reopen: boolean } | { ok: false; reason: 'not_allowed' | 'needs_action' | 'reviewer_must_differ' | 'needs_reviewer_role' };

/** Single source of truth for the corrective-action state machine. */
export function checkTransition(t: TransitionInput): TransitionCheck {
  if (!can.record(t.actor) || !TRANSITIONS[t.from].includes(t.to)) return { ok: false, reason: 'not_allowed' };
  if (t.to === 'review' && t.actionTaken.trim() === '') return { ok: false, reason: 'needs_action' };
  if (t.from === 'review') {
    // Confirming or rejecting is a review decision.
    if (t.reviewerSeparation) {
      if (!can.manageWork(t.actor)) return { ok: false, reason: 'needs_reviewer_role' };
      if (t.to === 'done' && t.assigneeId !== null && t.assigneeId === t.actor.id) return { ok: false, reason: 'reviewer_must_differ' };
    } else if (!can.manageWork(t.actor) && t.assigneeId !== t.actor.id) {
      return { ok: false, reason: 'needs_reviewer_role' };
    }
  }
  if (t.from === 'done' && !can.manageWork(t.actor)) return { ok: false, reason: 'needs_reviewer_role' };
  return { ok: true, reopen: t.from === 'done' };
}

// ------------------------------------------------------------------ checklist templates
const label = z.string().trim().min(1).max(200);

export const templateItemSchema = z.strictObject({
  key: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  label,
  /** check = OK / NG / N/A, number = measured value with optional limits, score = 0..max points */
  type: z.enum(['check', 'number', 'score']),
  required: z.boolean().default(true),
  commentOnNg: z.boolean().default(true),
  photoOnNg: z.boolean().default(false),
  unit: z.string().max(16).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  maxScore: z.number().int().min(1).max(100).optional(),
  hint: z.string().max(300).optional(),
});
export type TemplateItem = z.infer<typeof templateItemSchema>;

export const templateSettingsSchema = z.strictObject({
  /** Create a corrective action automatically for every NG item on submit (deduplicated per item). */
  autoRaiseOnNg: z.boolean().default(true),
});
export type TemplateSettings = z.infer<typeof templateSettingsSchema>;

export const templateBodySchema = z
  .strictObject({ items: z.array(templateItemSchema).max(100), settings: templateSettingsSchema.default({ autoRaiseOnNg: true }) })
  .refine((b) => new Set(b.items.map((i) => i.key)).size === b.items.length, { message: 'Item keys must be unique' })
  .refine((b) => b.items.every((i) => i.min === undefined || i.max === undefined || i.min <= i.max), { message: 'min must not exceed max' });
export type TemplateBody = z.infer<typeof templateBodySchema>;

export type Result = 'ok' | 'ng' | 'na';

export interface Answer {
  itemKey: string;
  result: Result | null;
  num: number | null;
  comment: string;
}

/** For number / score items the result is derived from the value, never typed by hand. */
export function deriveResult(item: TemplateItem, a: Pick<Answer, 'result' | 'num'>): Result | null {
  if (a.result === 'na') return 'na';
  if (item.type === 'check') return a.result;
  if (a.num === null || Number.isNaN(a.num)) return null;
  if (item.type === 'number') {
    if (item.min !== undefined && a.num < item.min) return 'ng';
    if (item.max !== undefined && a.num > item.max) return 'ng';
    return 'ok';
  }
  const max = item.maxScore ?? 5;
  if (a.num < 0 || a.num > max) return null;
  // A score at or below 40% of the maximum is treated as needing action.
  return a.num <= max * 0.4 ? 'ng' : 'ok';
}

export interface SubmissionProblem {
  itemKey: string;
  problem: 'missing' | 'comment_required' | 'photo_required' | 'out_of_range';
}

export interface InspectionSummary {
  total: number;
  ok: number;
  ng: number;
  na: number;
  unanswered: number;
  score: number | null;
  maxScore: number | null;
}

/**
 * Validates a checklist for submission. "Unanswered" is never treated as OK:
 * a required item without a result blocks submission.
 */
export function evaluateInspection(
  items: TemplateItem[],
  answers: Answer[],
  photosByItem: Record<string, number>,
): { problems: SubmissionProblem[]; summary: InspectionSummary; results: Record<string, Result | null> } {
  const byKey = new Map(answers.map((a) => [a.itemKey, a]));
  const problems: SubmissionProblem[] = [];
  const results: Record<string, Result | null> = {};
  const summary: InspectionSummary = { total: items.length, ok: 0, ng: 0, na: 0, unanswered: 0, score: null, maxScore: null };
  for (const item of items) {
    const a = byKey.get(item.key) ?? { itemKey: item.key, result: null, num: null, comment: '' };
    const result = deriveResult(item, a);
    results[item.key] = result;
    if (item.type === 'score' && a.num !== null && result === null) problems.push({ itemKey: item.key, problem: 'out_of_range' });
    if (result === null) {
      summary.unanswered++;
      if (item.required) problems.push({ itemKey: item.key, problem: 'missing' });
      continue;
    }
    summary[result]++;
    if (item.type === 'score' && result !== 'na' && a.num !== null) {
      summary.score = (summary.score ?? 0) + a.num;
      summary.maxScore = (summary.maxScore ?? 0) + (item.maxScore ?? 5);
    }
    if (result === 'ng') {
      if (item.commentOnNg && a.comment.trim() === '') problems.push({ itemKey: item.key, problem: 'comment_required' });
      if (item.photoOnNg && (photosByItem[item.key] ?? 0) === 0) problems.push({ itemKey: item.key, problem: 'photo_required' });
    }
  }
  return { problems, summary, results };
}

// ------------------------------------------------------------------ metrics
/** A rate with a zero denominator is "not applicable" (null), never 0% or 100%. */
export const rate = (done: number, total: number): number | null => (total > 0 ? Math.round((done / total) * 1000) / 10 : null);

export type ZoneState = 'no_data' | 'ok' | 'in_progress' | 'attention';

/** Zone state shown on the floor map. "Never inspected" is distinct from "fine". */
export function zoneState(z: { lastInspectedAt: string | null; openCount: number; overdueCount: number; highOpenCount: number }): ZoneState {
  if (z.overdueCount > 0 || z.highOpenCount > 0) return 'attention';
  if (z.openCount > 0) return 'in_progress';
  if (z.lastInspectedAt === null) return 'no_data';
  return 'ok';
}

// ------------------------------------------------------------------ export safety
/** Neutralises spreadsheet formula injection and quotes a CSV cell. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  // BOM so that spreadsheet apps detect UTF-8 (Japanese text) correctly.
  return '﻿' + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
