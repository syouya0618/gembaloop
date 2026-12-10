import { z } from 'zod';
import { addDays, dayOfMonth, daysInMonth, diffDays, eachDay, weekday, type Day } from './dates';

export const recurrenceSchema = z.discriminatedUnion('freq', [
  z.strictObject({ freq: z.literal('daily') }),
  z.strictObject({ freq: z.literal('weekly'), weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7) }),
  z.strictObject({ freq: z.literal('monthly'), monthDay: z.number().int().min(1).max(31) }),
  z.strictObject({ freq: z.literal('interval'), intervalDays: z.number().int().min(1).max(366) }),
]);
export type Recurrence = z.infer<typeof recurrenceSchema>;

export type OnClosed = 'skip' | 'next' | 'run';

export interface CalendarRules {
  /** Weekdays that are normally non-working (0 = Sunday). */
  closedWeekdays: number[];
  /** Explicit exceptions: a holiday on a working weekday, or a working day on a closed weekday. */
  exceptions: Record<Day, 'holiday' | 'workday'>;
}

export function isClosed(day: Day, cal: CalendarRules): boolean {
  const ex = cal.exceptions[day];
  if (ex === 'holiday') return true;
  if (ex === 'workday') return false;
  return cal.closedWeekdays.includes(weekday(day));
}

/** Whether the recurrence nominally falls on `day` (ignoring closed days). */
export function nominallyDue(rec: Recurrence, start: Day, day: Day): boolean {
  if (day < start) return false;
  switch (rec.freq) {
    case 'daily':
      return true;
    case 'weekly':
      return rec.weekdays.includes(weekday(day));
    case 'monthly':
      // "31st" in a 30-day month means the last day of that month.
      return dayOfMonth(day) === Math.min(rec.monthDay, daysInMonth(day));
    case 'interval':
      return diffDays(day, start) % rec.intervalDays === 0;
  }
}

export interface ScheduleInput {
  recurrence: Recurrence;
  startDate: Day;
  endDate: Day | null;
  onClosed: OnClosed;
}

/**
 * Days on which the task actually runs within [from, to].
 * - skip: a nominal day that is closed is dropped (no turn is consumed)
 * - next: it moves to the next open day (substitute day); duplicates collapse
 * - run:  closed days are ignored
 */
export function dueDays(def: ScheduleInput, from: Day, to: Day, cal: CalendarRules): Day[] {
  const end = def.endDate && def.endDate < to ? def.endDate : to;
  if (end < from) return [];
  // Look back far enough that a nominal day shifted forward into the window is not lost.
  const lookback = def.onClosed === 'next' ? 14 : 0;
  const scanFrom = addDays(from, -lookback) < def.startDate ? def.startDate : addDays(from, -lookback);
  const out = new Set<Day>();
  for (const day of eachDay(scanFrom, end)) {
    if (!nominallyDue(def.recurrence, def.startDate, day)) continue;
    let actual: Day | null = day;
    if (def.onClosed !== 'run' && isClosed(day, cal)) {
      if (def.onClosed === 'skip') actual = null;
      else {
        actual = day;
        for (let i = 0; i < 14 && isClosed(actual, cal); i++) actual = addDays(actual, 1);
        if (isClosed(actual, cal)) actual = null;
      }
    }
    if (actual && actual >= from && actual <= end) out.add(actual);
  }
  return [...out].sort();
}

/**
 * Fair round-robin: occurrence number `seq` (0-based, counted over actual run days only)
 * takes the next `per` members of the rotation. Closed days never consume a turn,
 * so every member gets the same number of turns over a full cycle.
 */
export function rotationAssignees(rotation: string[], per: number, seq: number): string[] {
  const n = rotation.length;
  if (n === 0) return [];
  const count = Math.min(per, n);
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(rotation[(seq * count + i) % n] as string);
  return out;
}

export interface PlannedOccurrence {
  day: Day;
  seq: number;
  assignees: string[];
}

/** Plans occurrences after an existing tail (`lastSeq` = seq of the latest existing occurrence, -1 when none). */
export function planOccurrences(
  def: ScheduleInput & { rotation: string[]; assigneesPer: number },
  from: Day,
  to: Day,
  cal: CalendarRules,
  lastSeq: number,
): PlannedOccurrence[] {
  return dueDays(def, from, to, cal).map((day, i) => {
    const seq = lastSeq + 1 + i;
    return { day, seq, assignees: rotationAssignees(def.rotation, def.assigneesPer, seq) };
  });
}

/** Turn counts per member — shown in the preview so fairness can be checked before publishing. */
export function fairness(plan: PlannedOccurrence[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const p of plan) for (const u of p.assignees) counts[u] = (counts[u] ?? 0) + 1;
  return counts;
}
