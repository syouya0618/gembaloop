import { describe, expect, it } from "vitest";
import { autoMapping } from "../../src/domain/import.ts";
import { importCommitInput, importRequestInput } from "../../src/server/services/imports.ts";

const base = {
  kind: "items" as const,
  sessionId: null,
  fileName: "items.csv",
  csv: "sku,name,unit\nA-1,Part,pcs\n",
  options: { duplicateMode: "skip" as const, errorMode: "all_or_nothing" as const, createMissingMasters: true },
};

describe("import request schema", () => {
  it("accepts the partial mapping that the preview returns (regression: Zod 4 enum records are exhaustive)", () => {
    const mapping = autoMapping("items", ["sku", "name", "unit"]);
    expect(importRequestInput.safeParse({ ...base, mapping }).success).toBe(true);
    expect(importCommitInput.safeParse({ ...base, mapping, fingerprint: "a".repeat(64) }).success).toBe(true);
  });

  it("rejects unknown mapping fields and out-of-range columns", () => {
    expect(importRequestInput.safeParse({ ...base, mapping: { price: 1 } }).success).toBe(false);
    expect(importRequestInput.safeParse({ ...base, mapping: { sku: 99 } }).success).toBe(false);
  });
});
