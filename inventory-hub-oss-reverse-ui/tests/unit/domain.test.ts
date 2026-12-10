import { describe, expect, it } from "vitest";
import { CsvError, parseCsv } from "../../src/domain/csv.ts";
import { duplicateSignature, groupDuplicates } from "../../src/domain/duplicates.ts";
import { buildSnapshot, canonicalJson, escapeFormula, renderCsv, renderJson } from "../../src/domain/export.ts";
import { autoMapping, type ExistingState, planImport } from "../../src/domain/import.ts";
import { canAddLine, canEditLine, canRestoreLine, nextStatus, sessionActions } from "../../src/domain/permissions.ts";
import { skuKey } from "../../src/domain/sku.ts";
import { computeStats, progressPercent } from "../../src/domain/stats.ts";
import type { CountLine } from "../../src/domain/types.ts";
import { createLineInput, updateLineInput } from "../../src/domain/validation.ts";

function line(over: Partial<CountLine>): CountLine {
  return {
    id: over.id ?? crypto.randomUUID(),
    sessionId: "s1",
    itemId: null,
    sku: "A-1",
    skuKey: skuKey(over.sku ?? "A-1"),
    name: "Part",
    category: null,
    location: null,
    unit: "pcs",
    quantity: null,
    note: null,
    extra: {},
    origin: "manual",
    createdById: "u1",
    createdByName: "U1",
    countedByName: null,
    countedAt: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    updatedByName: "U1",
    version: 1,
    deletedAt: null,
    deletedById: null,
    deletedByName: null,
    ...over,
  };
}

describe("sku", () => {
  it("normalises width, case and spaces", () => {
    expect(skuKey(" ａ－１０２４ ")).toBe(skuKey("A-1024".replace("-", "－")));
    expect(skuKey("ａｂｃ")).toBe("ABC");
    expect(skuKey("abc")).not.toBe(skuKey("abd"));
  });
});

describe("permissions", () => {
  it("follow the matrix", () => {
    expect(canAddLine("worker", "active")).toBe(true);
    expect(canAddLine("worker", "closed")).toBe(false);
    expect(canAddLine("viewer", "active")).toBe(false);
    expect(canEditLine("admin", "closed")).toBe(true);
    expect(canEditLine("worker", "closed")).toBe(false);
    expect(canEditLine("admin", "exported")).toBe(false);
    expect(canRestoreLine("worker", "active", "u1", "u1")).toBe(true);
    expect(canRestoreLine("worker", "active", "u2", "u1")).toBe(false);
    expect(sessionActions("admin", "closed")).toMatchObject({ reopen: true, exportFinal: true, close: false });
    expect(sessionActions("worker", "active").close).toBe(false);
  });

  it("only allows the documented transitions", () => {
    expect(nextStatus("active", "close")).toBe("closed");
    expect(nextStatus("closed", "reopen")).toBe("active");
    expect(nextStatus("closed", "export")).toBe("exported");
    expect(nextStatus("active", "export")).toBeNull();
    expect(nextStatus("exported", "reopen")).toBeNull();
  });
});

describe("validation", () => {
  const base = {
    sku: " A-1 ",
    name: "Part",
    unit: "pcs",
    quantity: 0,
    clientRequestId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  };
  it("accepts zero and null quantities and trims text", () => {
    expect(createLineInput.parse(base).quantity).toBe(0);
    expect(createLineInput.parse({ ...base, quantity: null }).quantity).toBeNull();
    expect(createLineInput.parse(base).sku).toBe("A-1");
  });
  it("rejects negative, fractional and unknown fields", () => {
    expect(createLineInput.safeParse({ ...base, quantity: -1 }).success).toBe(false);
    expect(createLineInput.safeParse({ ...base, quantity: 1.5 }).success).toBe(false);
    expect(createLineInput.safeParse({ ...base, createdBy: "someone" }).success).toBe(false);
    expect(updateLineInput.safeParse({ ...base, expectedVersion: 0 }).success).toBe(false);
  });
  it("rejects control characters", () => {
    expect(createLineInput.safeParse({ ...base, name: "bad\u0007" }).success).toBe(false);
  });
});

describe("stats", () => {
  it("shows no percentage without planned targets", () => {
    const stats = computeStats([line({ quantity: 3 }), line({ quantity: 0 })], { groups: 0, unreviewed: 0 });
    expect(stats.progressPercent).toBeNull();
    expect(stats.counted).toBe(2);
  });
  it("counts zero as counted and null as pending; floors the percentage", () => {
    const lines = [
      line({ origin: "planned", quantity: 0 }),
      line({ origin: "planned", quantity: null }),
      line({ origin: "planned", quantity: 5 }),
      line({ origin: "manual", quantity: 1 }),
      line({ origin: "planned", quantity: null, deletedAt: "2026-12-01T00:00:00Z" }),
    ];
    const stats = computeStats(lines, { groups: 0, unreviewed: 0 });
    expect(stats).toMatchObject({ total: 4, counted: 3, pending: 1, plannedTotal: 3, plannedCounted: 2 });
    expect(stats.progressPercent).toBe(66);
    expect(progressPercent(199, 200)).toBe(99);
  });
});

describe("duplicates", () => {
  it("groups by normalised SKU, ignores deleted lines and never merges", async () => {
    const a = line({ sku: "A-1", location: "A-01", quantity: 3 });
    const b = line({ sku: "ａ-1", location: "A-03", quantity: 2 });
    const c = line({ sku: "B-1" });
    const d = line({ sku: "A-1", deletedAt: "2026-12-01T00:00:00Z" });
    const groups = await groupDuplicates([a, b, c, d]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.lines.map((l) => l.id).sort()).toEqual([a.id, b.id].sort());
    expect(groups[0]?.spansLocations).toBe(true);
    expect(groups[0]?.countedTotal).toBe(5);
  });
  it("invalidates a review when a line changes", async () => {
    const a = line({ sku: "A-1" });
    const b = line({ sku: "A-1" });
    const sig = await duplicateSignature([a, b]);
    const reviewed = await groupDuplicates([a, b], [{ skuKey: "A-1", signature: sig, reviewedAt: "x", reviewedByName: "R", note: null }]);
    expect(reviewed[0]?.reviewed).toBe(true);
    const changed = await groupDuplicates(
      [a, { ...b, version: 2 }],
      [{ skuKey: "A-1", signature: sig, reviewedAt: "x", reviewedByName: "R", note: null }],
    );
    expect(changed[0]?.reviewed).toBe(false);
  });
});

describe("export", () => {
  it("neutralises spreadsheet formulas but leaves normal text alone", () => {
    for (const bad of ["=SUM(A1)", "+1", "-2+3", "@cmd", "\tx", "＝1"]) expect(escapeFormula(bad).startsWith("'")).toBe(true);
    for (const ok of ["A-1", "Part", "1", ""]) expect(escapeFormula(ok)).toBe(ok);
  });

  const snapshot = buildSnapshot({
    kind: "final",
    exportedAt: "2026-12-02T10:00:00.000Z",
    exportedBy: "Admin",
    workspaceName: "WS",
    session: { id: "s1", name: "Dec", status: "closed", dueDate: null, closedAt: null },
    customFields: [{ key: "lot", label: "Lot" }],
    lines: [
      line({ sku: "B-2", quantity: 0, extra: { lot: "L1", ignored: "x" } }),
      line({ sku: "A-1", name: '=HYPERLINK("x")', quantity: null, note: 'say "hi", ok' }),
      line({ sku: "C-3", deletedAt: "2026-12-01T00:00:00Z" }),
    ],
  });

  it("keeps null and zero distinct, excludes deleted lines and sorts by SKU", () => {
    expect(snapshot.summary).toEqual({ lines: 2, counted: 1, notCounted: 1 });
    expect(snapshot.lines.map((l) => l.sku)).toEqual(["A-1", "B-2"]);
    expect(snapshot.lines[1]?.extra).toEqual({ lot: "L1" });
  });

  it("renders CSV with BOM, quoting and formula protection", () => {
    const csv = renderCsv(snapshot, { locale: "en", bom: true });
    expect(csv.startsWith("\uFEFFSKU,Name")).toBe(true);
    const rows = csv.split("\r\n");
    expect(rows[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(rows[1]).toContain(",,pcs,not counted,");
    expect(rows[1]).toContain('"say ""hi"", ok"');
    expect(rows[2]).toContain(",0,pcs,counted,");
    expect(renderCsv(snapshot, { locale: "ja", bom: false }).startsWith("品番")).toBe(true);
  });

  it("renders versioned JSON and canonical JSON is key-order independent", () => {
    const json = JSON.parse(renderJson(snapshot));
    expect(json.format).toBe("inventory-hub.count-export");
    expect(json.schemaVersion).toBe(1);
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(canonicalJson({ a: [2, { c: 2, d: 1 }], b: 1 }));
  });
});

describe("csv", () => {
  it("parses quotes, embedded newlines, BOM and CRLF", () => {
    const parsed = parseCsv('\uFEFFsku,name\r\nA-1,"Bolt, M8"\r\n"B-2","line\nbreak"\r\n\r\n');
    expect(parsed.header).toEqual(["sku", "name"]);
    expect(parsed.rows.map((r) => r.cells)).toEqual([
      ["A-1", "Bolt, M8"],
      ["B-2", "line\nbreak"],
    ]);
    expect(parsed.rows[1]?.line).toBe(3);
  });
  it("detects tab and semicolon separators", () => {
    expect(parseCsv("a\tb\n1\t2").delimiter).toBe("\t");
    expect(parseCsv("a;b\n1;2").delimiter).toBe(";");
  });
  it("reports broken files", () => {
    expect(() => parseCsv('a,b\n"open,1')).toThrow(CsvError);
    expect(() => parseCsv("   ")).toThrow(CsvError);
    expect(() => parseCsv("a\n1\n2\n3", { maxRows: 2, maxColumns: 5 })).toThrow(/too_many_rows/);
  });
});

describe("import planner", () => {
  const empty: ExistingState = {
    items: new Map(),
    categories: new Set(["parts"]),
    locations: new Set(),
    units: new Set(["pcs"]),
    sessionLineKeys: new Set(),
  };

  it("maps Japanese and English headers automatically", () => {
    expect(autoMapping("items", ["品番", "品名", "単位", "区分"])).toMatchObject({ sku: 0, name: 1, unit: 2, category: 3 });
    expect(autoMapping("lines", ["SKU", "Name", "Qty"])).toMatchObject({ sku: 0, name: 1, quantity: 2, unit: null });
  });

  it("all-or-nothing blocks commit on any error; valid-only commits the rest", () => {
    const parsed = parseCsv("sku,name,unit\nA-1,Part,pcs\n,Missing sku,pcs\nA-1,Again,pcs\n");
    const mapping = autoMapping("items", parsed.header);
    const strict = planImport(
      "items",
      parsed,
      mapping,
      { duplicateMode: "skip", errorMode: "all_or_nothing", createMissingMasters: true },
      empty,
    );
    expect(strict.counts).toEqual({ insert: 1, update: 0, skip: 0, error: 2 });
    expect(strict.canCommit).toBe(false);
    expect(strict.rows[2]?.errors[0]?.code).toBe("duplicate_in_file");
    const lenient = planImport(
      "items",
      parsed,
      mapping,
      { duplicateMode: "skip", errorMode: "valid_only", createMissingMasters: true },
      empty,
    );
    expect(lenient.canCommit).toBe(true);
  });

  it("never overwrites existing items unless update mode is chosen", () => {
    const existing: ExistingState = {
      ...empty,
      items: new Map([
        ["A-1", { id: "i1", sku: "A-1", name: "Old", unit: "pcs", categoryName: null, locationName: null, barcode: null, note: null }],
      ]),
    };
    const parsed = parseCsv("sku,name,unit\nA-1,New,pcs\n");
    const mapping = autoMapping("items", parsed.header);
    const skip = planImport(
      "items",
      parsed,
      mapping,
      { duplicateMode: "skip", errorMode: "all_or_nothing", createMissingMasters: true },
      existing,
    );
    expect(skip.rows[0]).toMatchObject({ action: "skip", reason: "exists", changes: ["name"] });
    const update = planImport(
      "items",
      parsed,
      mapping,
      { duplicateMode: "update", errorMode: "all_or_nothing", createMissingMasters: true },
      existing,
    );
    expect(update.rows[0]).toMatchObject({ action: "update", itemId: "i1" });
  });

  it("lists or rejects unknown master values", () => {
    const parsed = parseCsv("sku,name,unit,category\nA-1,Part,box,Tools\n");
    const mapping = autoMapping("items", parsed.header);
    const create = planImport(
      "items",
      parsed,
      mapping,
      { duplicateMode: "skip", errorMode: "all_or_nothing", createMissingMasters: true },
      empty,
    );
    expect(create.newMasters).toEqual({ categories: ["Tools"], locations: [], units: ["box"] });
    const reject = planImport(
      "items",
      parsed,
      mapping,
      { duplicateMode: "skip", errorMode: "all_or_nothing", createMissingMasters: false },
      empty,
    );
    expect(reject.counts.error).toBe(1);
  });

  it("imports blank quantities as not counted and rejects invalid ones", () => {
    const parsed = parseCsv('sku,name,unit,quantity\nA-1,Part,pcs,\nA-2,Part,pcs,0\nA-3,Part,pcs,-1\nA-4,Part,pcs,"1,200"\n');
    const plan = planImport(
      "lines",
      parsed,
      autoMapping("lines", parsed.header),
      { duplicateMode: "skip", errorMode: "valid_only", createMissingMasters: true },
      empty,
    );
    expect(plan.rows.map((r) => r.values.quantity)).toEqual([null, 0, null, 1200]);
    expect(plan.rows[2]?.action).toBe("error");
  });
});
