import { describe, expect, it } from "vitest";
import { replayOutcome } from "../../src/client/entry-replay.ts";
import type { LineInput } from "../../src/client/port.ts";
import type { CountLine } from "../../src/domain/types.ts";

const input: LineInput = {
  itemId: null,
  sku: "A-1",
  name: "Bracket",
  category: null,
  location: "A-01",
  unit: "pcs",
  quantity: 12,
  note: null,
  extra: { lot: "L1" },
};

function saved(overrides: Partial<CountLine> = {}): CountLine {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    sessionId: "00000000-0000-4000-8000-000000000002",
    itemId: null,
    sku: "A-1",
    skuKey: "A-1",
    name: "Bracket",
    category: null,
    location: "A-01",
    unit: "pcs",
    quantity: 12,
    note: null,
    extra: { lot: "L1" },
    origin: "manual",
    createdById: "u1",
    createdByName: "Worker",
    countedByName: "Worker",
    countedAt: "2026-12-03T00:00:00.000Z",
    updatedAt: "2026-12-03T00:00:00.000Z",
    updatedByName: "Worker",
    version: 1,
    deletedAt: null,
    deletedById: null,
    deletedByName: null,
    ...overrides,
  };
}

describe("replayed create (an earlier submission had been saved)", () => {
  it("identical values: nothing left to do", () => {
    expect(replayOutcome(input, saved()).kind).toBe("saved");
  });

  it("only this user's later typing differs: edit the saved line at version 1", () => {
    const r = replayOutcome({ ...input, quantity: 13 }, saved());
    expect(r).toMatchObject({ kind: "own-changes", base: { version: 1 } });
  });

  it("someone else edited it meanwhile: conflict, and the edit base stays at version 1 so a plain Save cannot overwrite", () => {
    const theirs = saved({ quantity: 20, version: 2 });
    const r = replayOutcome({ ...input, quantity: 13 }, theirs);
    expect(r.kind).toBe("conflict");
    if (r.kind !== "conflict") return;
    expect(r.base.version).toBe(1);
    expect(r.theirs.version).toBe(2);
  });

  it("deleted meanwhile: reported, not shown as saved", () => {
    expect(replayOutcome(input, saved({ deletedAt: "2026-12-03T01:00:00.000Z" })).kind).toBe("deleted");
  });

  it("custom-field differences count; empty values do not", () => {
    expect(replayOutcome({ ...input, extra: { lot: "L2" } }, saved()).kind).toBe("own-changes");
    expect(replayOutcome({ ...input, extra: { lot: "L1", color: "" } }, saved()).kind).toBe("saved");
  });
});
