import type { CountLine } from "../domain/types.ts";
import type { LineInput } from "./port.ts";

/** True when the saved line already has exactly these (validated, trimmed) values. */
export function sameAsLine(input: LineInput, line: CountLine): boolean {
  const pick = (v: LineInput | CountLine) => [v.sku, v.name, v.category, v.location, v.unit, v.quantity, v.note];
  const extra = (e: Record<string, string>) =>
    JSON.stringify(
      Object.entries(e)
        .filter(([, v]) => v !== "")
        .sort(),
    );
  return JSON.stringify(pick(input)) === JSON.stringify(pick(line)) && extra(input.extra) === extra(line.extra);
}

/**
 * What to do when a create was answered with "replayed" (an earlier, e.g. timed-out, submission with the same
 * clientRequestId had already been saved). `base` is the line the form must be edited against from now on.
 *
 * The base version is always 1 — the version this user's own create produced. Using the server's newer version
 * would let a plain Save overwrite someone else's edit without the conflict comparison (re-audit cycle 3).
 */
export type ReplayOutcome =
  | { kind: "saved" } // identical to what the user sees now: nothing left to do
  | { kind: "deleted" } // someone deleted the line in the meantime
  | { kind: "own-changes"; base: CountLine } // only this user's later typing differs: Save updates the line
  | { kind: "conflict"; base: CountLine; theirs: CountLine }; // someone else edited it: show theirs/mine

export function replayOutcome(input: LineInput, line: CountLine): ReplayOutcome {
  if (line.deletedAt) return { kind: "deleted" };
  const base = { ...line, version: 1 };
  if (line.version > 1) return sameAsLine(input, line) ? { kind: "saved" } : { kind: "conflict", base, theirs: line };
  return sameAsLine(input, line) ? { kind: "saved" } : { kind: "own-changes", base };
}
