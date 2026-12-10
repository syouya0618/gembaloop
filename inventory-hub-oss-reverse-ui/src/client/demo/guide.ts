import type { SessionStats, SessionStatus } from "../../domain/types.ts";

/**
 * The demo's main path: scan and count → review duplicates → close, finalise and export.
 * Each step's state is derived from the same statistics the dashboard shows (src/domain/stats.ts), so the guide can never
 * disagree with the numbers next to it and needs no state of its own.
 */
export type DemoStepKey = "count" | "duplicates" | "finish";

export interface DemoStep {
  key: DemoStepKey;
  done: boolean;
  /** Lines still not counted / duplicate groups still to review; null when the step has no count. */
  remaining: number | null;
  /** The first step that is not done yet; none once the count is exported (it is read-only from then on). */
  current: boolean;
}

export function demoSteps(stats: Pick<SessionStats, "pending" | "unreviewedDuplicateGroups">, status: SessionStatus): DemoStep[] {
  const steps: Omit<DemoStep, "current">[] = [
    { key: "count", done: stats.pending === 0, remaining: stats.pending },
    { key: "duplicates", done: stats.unreviewedDuplicateGroups === 0, remaining: stats.unreviewedDuplicateGroups },
    { key: "finish", done: status === "exported", remaining: null },
  ];
  const next = status === "exported" ? -1 : steps.findIndex((s) => !s.done);
  return steps.map((s, i) => ({ ...s, current: i === next }));
}
