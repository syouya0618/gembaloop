import type { CountLine, GroupProgress, SessionStats } from "./types.ts";

/**
 * Progress statistics for one session (used by the browser demo; the server computes the same
 * numbers in SQL — tests/db/stats-parity.test.ts keeps both in sync).
 */
export function computeStats(
  lines: Pick<CountLine, "quantity" | "origin" | "category" | "location" | "skuKey" | "deletedAt">[],
  duplicateInfo: { groups: number; unreviewed: number },
): SessionStats {
  const live = lines.filter((l) => !l.deletedAt);
  const counted = live.filter((l) => l.quantity !== null).length;
  const planned = live.filter((l) => l.origin !== "manual");
  const plannedCounted = planned.filter((l) => l.quantity !== null).length;
  return {
    total: live.length,
    counted,
    pending: live.length - counted,
    plannedTotal: planned.length,
    plannedCounted,
    progressPercent: progressPercent(plannedCounted, planned.length),
    duplicateGroups: duplicateInfo.groups,
    unreviewedDuplicateGroups: duplicateInfo.unreviewed,
    byCategory: groupProgress(live, (l) => l.category),
    byLocation: groupProgress(live, (l) => l.location),
  };
}

/** Floor, so 99.6 % never shows as "100 %" while something is still missing. */
export function progressPercent(done: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.floor((done / total) * 100);
}

function groupProgress<T extends { quantity: number | null }>(lines: T[], keyOf: (line: T) => string | null): GroupProgress[] {
  const map = new Map<string, GroupProgress>();
  for (const line of lines) {
    const key = keyOf(line) ?? "";
    const entry = map.get(key) ?? { key, total: 0, counted: 0 };
    entry.total += 1;
    if (line.quantity !== null) entry.counted += 1;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}
