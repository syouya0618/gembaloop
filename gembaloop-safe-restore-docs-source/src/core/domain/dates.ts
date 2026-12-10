/**
 * Calendar-date helpers. A "day" is always a `YYYY-MM-DD` string in the organisation's time zone.
 * Never use `new Date('YYYY-MM-DD')` for local reasoning; go through these helpers (all math is done in UTC).
 */
export type Day = string;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDay(v: unknown): v is Day {
  if (typeof v !== 'string' || !DAY_RE.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

const toUtc = (day: Day): number => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
};

const fromUtc = (ms: number): Day => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day: Day, n: number): Day => fromUtc(toUtc(day) + n * 86_400_000);
export const diffDays = (a: Day, b: Day): number => Math.round((toUtc(a) - toUtc(b)) / 86_400_000);
/** 0 = Sunday … 6 = Saturday */
export const weekday = (day: Day): number => new Date(toUtc(day)).getUTCDay();
export const dayOfMonth = (day: Day): number => Number(day.slice(8, 10));
export const monthStart = (day: Day): Day => `${day.slice(0, 7)}-01`;
export const daysInMonth = (day: Day): number => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
export const monthEnd = (day: Day): Day => `${day.slice(0, 7)}-${String(daysInMonth(day)).padStart(2, '0')}`;
export const addMonths = (day: Day, n: number): Day => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return fromUtc(t.getTime());
};
/** Start of the week containing `day` (weekStart: 0 = Sunday, 1 = Monday). */
export const weekStartOf = (day: Day, weekStart = 1): Day => addDays(day, -((weekday(day) - weekStart + 7) % 7));

export function eachDay(from: Day, to: Day): Day[] {
  const out: Day[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The calendar date "now" in an IANA time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): Day {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const day = `${get('year')}-${get('month')}-${get('day')}`;
    if (isDay(day)) return day;
  } catch {
    // invalid zone falls through to UTC
  }
  return now.toISOString().slice(0, 10);
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
