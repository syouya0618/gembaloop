import { describe, expect, it } from 'vitest';
import { addDays, addMonths, daysInMonth, diffDays, isDay, monthEnd, todayIn, weekday, weekStartOf } from '@/core/domain/dates';
import { dueDays, fairness, isClosed, planOccurrences, recurrenceSchema, rotationAssignees, type CalendarRules } from '@/core/domain/recurrence';
import { checkTransition, csvCell, deriveResult, evaluateInspection, nextStatuses, rate, templateBodySchema, toCsv, zoneState, type Actor, type TemplateItem } from '@/core/domain/rules';

const cal = (exceptions: CalendarRules['exceptions'] = {}): CalendarRules => ({ closedWeekdays: [0, 6], exceptions });

describe('dates', () => {
  it('validates real calendar days only', () => {
    expect(isDay('2026-02-28')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-2-3')).toBe(false);
    expect(isDay(20260203)).toBe(false);
  });
  it('does day arithmetic without time-zone drift', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(diffDays('2026-03-10', '2026-03-01')).toBe(9);
    expect(weekday('2026-12-07')).toBe(1);
    expect(weekStartOf('2026-12-09', 1)).toBe('2026-12-07');
    expect(monthEnd('2026-02-10')).toBe('2026-02-28');
    expect(daysInMonth('2024-02-01')).toBe(29);
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-01');
  });
  it('computes "today" in the organisation time zone, not in UTC', () => {
    const now = new Date('2026-12-06T15:30:00Z'); // 00:30 on the 7th in Tokyo
    expect(todayIn('Asia/Tokyo', now)).toBe('2026-12-07');
    expect(todayIn('UTC', now)).toBe('2026-12-06');
    expect(todayIn('Not/AZone', now)).toBe('2026-12-06');
  });
});

describe('recurrence', () => {
  const base = { startDate: '2026-12-01', endDate: null, onClosed: 'skip' as const };
  it('daily + skip drops closed days', () => {
    const days = dueDays({ ...base, recurrence: { freq: 'daily' } }, '2026-12-04', '2026-12-08', cal());
    expect(days).toEqual(['2026-12-04', '2026-12-07', '2026-12-08']);
  });
  it('holiday and forced-workday exceptions override the weekday rule', () => {
    const c = cal({ '2026-12-07': 'holiday', '2026-12-05': 'workday' });
    expect(isClosed('2026-12-07', c)).toBe(true);
    expect(isClosed('2026-12-05', c)).toBe(false);
    expect(dueDays({ ...base, recurrence: { freq: 'daily' } }, '2026-12-04', '2026-12-08', c)).toEqual(['2026-12-04', '2026-12-05', '2026-12-08']);
  });
  it('"next" moves a closed day to the next open day and never duplicates', () => {
    // Monthly on the 5th; 2026-12-05 is a Saturday → Monday the 7th.
    expect(dueDays({ ...base, startDate: '2026-11-01', onClosed: 'next', recurrence: { freq: 'monthly', monthDay: 5 } }, '2026-12-01', '2026-12-31', cal())).toEqual(['2026-12-07']);
    // Daily + next: the weekend collapses into Monday, which is due anyway.
    const d = dueDays({ ...base, onClosed: 'next', recurrence: { freq: 'daily' } }, '2026-12-04', '2026-12-08', cal());
    expect(d).toEqual(['2026-12-04', '2026-12-07', '2026-12-08']);
  });
  it('"run" ignores closed days; weekly, monthly (short month) and interval rules', () => {
    expect(dueDays({ ...base, onClosed: 'run', recurrence: { freq: 'daily' } }, '2026-12-05', '2026-12-06', cal())).toEqual(['2026-12-05', '2026-12-06']);
    expect(dueDays({ ...base, recurrence: { freq: 'weekly', weekdays: [2, 5] } }, '2026-12-01', '2026-12-12', cal())).toEqual(['2026-12-01', '2026-12-04', '2026-12-08', '2026-12-11']);
    expect(dueDays({ startDate: '2027-01-01', endDate: null, onClosed: 'run', recurrence: { freq: 'monthly', monthDay: 31 } }, '2027-02-01', '2027-02-28', cal())).toEqual(['2027-02-28']);
    expect(dueDays({ ...base, onClosed: 'run', recurrence: { freq: 'interval', intervalDays: 3 } }, '2026-12-01', '2026-12-10', cal())).toEqual(['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10']);
  });
  it('respects start and end dates', () => {
    expect(dueDays({ startDate: '2026-12-08', endDate: '2026-12-09', onClosed: 'skip', recurrence: { freq: 'daily' } }, '2026-12-01', '2026-12-31', cal())).toEqual(['2026-12-08', '2026-12-09']);
  });
  it('rotates fairly: closed days do not consume a turn', () => {
    const plan = planOccurrences({ ...base, recurrence: { freq: 'daily' }, rotation: ['a', 'b', 'c'], assigneesPer: 1 }, '2026-12-01', '2026-12-21', cal(), -1);
    expect(plan.map((p) => p.assignees[0]).slice(0, 6)).toEqual(['a', 'b', 'c', 'a', 'b', 'c']);
    const counts = Object.values(fairness(plan));
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(rotationAssignees(['a', 'b', 'c'], 2, 1)).toEqual(['c', 'a']);
    expect(rotationAssignees([], 2, 5)).toEqual([]);
    expect(rotationAssignees(['a'], 3, 4)).toEqual(['a']);
  });
  it('rejects malformed recurrence definitions', () => {
    expect(recurrenceSchema.safeParse({ freq: 'weekly', weekdays: [] }).success).toBe(false);
    expect(recurrenceSchema.safeParse({ freq: 'daily', extra: 1 }).success).toBe(false);
    expect(recurrenceSchema.safeParse({ freq: 'interval', intervalDays: 0 }).success).toBe(false);
  });
});

describe('improvement state machine', () => {
  const worker: Actor = { id: 'w', role: 'worker', name: 'W' };
  const other: Actor = { id: 'w2', role: 'worker', name: 'W2' };
  const leader: Actor = { id: 'l', role: 'leader', name: 'L' };
  const viewer: Actor = { id: 'v', role: 'viewer', name: 'V' };
  const t = (from: Parameters<typeof checkTransition>[0]['from'], to: Parameters<typeof checkTransition>[0]['to'], actor: Actor, extra: Partial<Parameters<typeof checkTransition>[0]> = {}) =>
    checkTransition({ from, to, actor, assigneeId: 'w', reviewerSeparation: true, actionTaken: 'done it', ...extra });

  it('only allows the defined edges', () => {
    expect(nextStatuses('open')).toEqual(['in_progress']);
    expect(t('open', 'done', leader).ok).toBe(false);
    expect(t('open', 'review', worker).ok).toBe(false);
    expect(t('open', 'in_progress', worker)).toEqual({ ok: true, reopen: false });
  });
  it('needs a description of the action before review', () => {
    expect(t('in_progress', 'review', worker, { actionTaken: '   ' })).toEqual({ ok: false, reason: 'needs_action' });
    expect(t('in_progress', 'review', worker).ok).toBe(true);
  });
  it('separates the reviewer from the person who did the work', () => {
    expect(t('review', 'done', worker)).toEqual({ ok: false, reason: 'needs_reviewer_role' });
    expect(t('review', 'done', leader, { assigneeId: 'l' })).toEqual({ ok: false, reason: 'reviewer_must_differ' });
    expect(t('review', 'done', leader).ok).toBe(true);
    // Sending back is a review decision too, but the assignee-leader may send their own work back.
    expect(t('review', 'in_progress', leader, { assigneeId: 'l' }).ok).toBe(true);
  });
  it('without separation the assignee may confirm, others still may not', () => {
    expect(t('review', 'done', worker, { reviewerSeparation: false }).ok).toBe(true);
    expect(t('review', 'done', other, { reviewerSeparation: false })).toEqual({ ok: false, reason: 'needs_reviewer_role' });
  });
  it('reopening is a leader decision and is flagged', () => {
    expect(t('done', 'in_progress', worker)).toEqual({ ok: false, reason: 'needs_reviewer_role' });
    expect(t('done', 'in_progress', leader)).toEqual({ ok: true, reopen: true });
  });
  it('viewers can never transition', () => {
    expect(t('open', 'in_progress', viewer)).toEqual({ ok: false, reason: 'not_allowed' });
  });
});

describe('checklist evaluation', () => {
  const item = (key: string, extra: Partial<TemplateItem> = {}): TemplateItem => ({ key, label: key, type: 'check', required: true, commentOnNg: true, photoOnNg: false, ...extra });
  it('never treats "not answered" as OK', () => {
    const { problems, summary, results } = evaluateInspection([item('a'), item('b', { required: false })], [], {});
    expect(results).toEqual({ a: null, b: null });
    expect(summary).toMatchObject({ total: 2, ok: 0, unanswered: 2 });
    expect(problems).toEqual([{ itemKey: 'a', problem: 'missing' }]);
  });
  it('requires comment / photo on NG when configured', () => {
    const items = [item('a'), item('b', { photoOnNg: true, commentOnNg: false })];
    const answers = [{ itemKey: 'a', result: 'ng' as const, num: null, comment: ' ' }, { itemKey: 'b', result: 'ng' as const, num: null, comment: '' }];
    expect(evaluateInspection(items, answers, {}).problems).toEqual([{ itemKey: 'a', problem: 'comment_required' }, { itemKey: 'b', problem: 'photo_required' }]);
    expect(evaluateInspection(items, [{ ...answers[0]!, comment: 'oil' }, answers[1]!], { b: 1 }).problems).toEqual([]);
  });
  it('derives number and score results from the value, and N/A wins', () => {
    const num = item('n', { type: 'number', min: 0.4, max: 0.7 });
    expect(deriveResult(num, { result: null, num: 0.5 })).toBe('ok');
    expect(deriveResult(num, { result: null, num: 0.82 })).toBe('ng');
    expect(deriveResult(num, { result: null, num: null })).toBeNull();
    expect(deriveResult(num, { result: 'na', num: 0.9 })).toBe('na');
    // A typed "ok" on a number item is ignored: only the value counts.
    expect(deriveResult(num, { result: 'ok', num: 0.9 })).toBe('ng');
    const score = item('s', { type: 'score', maxScore: 5 });
    expect(deriveResult(score, { result: null, num: 2 })).toBe('ng');
    expect(deriveResult(score, { result: null, num: 3 })).toBe('ok');
    expect(deriveResult(score, { result: null, num: 9 })).toBeNull();
    const ev = evaluateInspection([score], [{ itemKey: 's', result: null, num: 4, comment: '' }], {});
    expect(ev.summary).toMatchObject({ score: 4, maxScore: 5, ok: 1 });
  });
  it('rejects templates with duplicate keys or inverted limits', () => {
    expect(templateBodySchema.safeParse({ items: [item('a'), item('a')] }).success).toBe(false);
    expect(templateBodySchema.safeParse({ items: [item('a', { type: 'number', min: 2, max: 1 })] }).success).toBe(false);
    expect(templateBodySchema.safeParse({ items: [item('a')] }).success).toBe(true);
  });
});

describe('metrics and export safety', () => {
  it('a zero denominator is "not applicable", not 0% or 100%', () => {
    expect(rate(0, 0)).toBeNull();
    expect(rate(1, 3)).toBe(33.3);
    expect(rate(3, 3)).toBe(100);
  });
  it('distinguishes "never inspected" from "fine"', () => {
    expect(zoneState({ lastInspectedAt: null, openCount: 0, overdueCount: 0, highOpenCount: 0 })).toBe('no_data');
    expect(zoneState({ lastInspectedAt: '2026-12-01T00:00:00Z', openCount: 0, overdueCount: 0, highOpenCount: 0 })).toBe('ok');
    expect(zoneState({ lastInspectedAt: null, openCount: 2, overdueCount: 0, highOpenCount: 0 })).toBe('in_progress');
    expect(zoneState({ lastInspectedAt: '2026-12-01T00:00:00Z', openCount: 1, overdueCount: 1, highOpenCount: 0 })).toBe('attention');
  });
  it('neutralises spreadsheet formulas and quotes CSV correctly', () => {
    for (const evil of ['=1+1', '+SUM(A1)', '-2', '@cmd', '\tx', '\rx']) expect(csvCell(evil).replace(/^"/, '').startsWith("'")).toBe(true);
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    expect(csvCell(-5)).toBe('-5'); // a real number is not text and stays numeric
    expect(csvCell(null)).toBe('');
    const csv = toCsv(['h1', 'h2'], [['=HYPERLINK("x")', 2]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"\'=HYPERLINK(""x"")",2');
  });
});
