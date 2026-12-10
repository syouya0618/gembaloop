import type { ParsedCsv } from "./csv.ts";
import { skuKey } from "./sku.ts";

/**
 * CSV import planner. It never writes anything: it turns a parsed file plus the current
 * database state into an explicit plan (insert / update / skip / error per row) that the user
 * previews. The server re-computes the same plan inside the commit transaction and refuses to
 * commit when it differs from what was previewed.
 */
export type ImportKind = "items" | "lines";
export type ImportField = "sku" | "name" | "unit" | "category" | "location" | "barcode" | "quantity" | "note";

export const IMPORT_FIELDS: Record<ImportKind, { key: ImportField; required: boolean }[]> = {
  items: [
    { key: "sku", required: true },
    { key: "name", required: true },
    { key: "unit", required: true },
    { key: "category", required: false },
    { key: "location", required: false },
    { key: "barcode", required: false },
    { key: "note", required: false },
  ],
  lines: [
    { key: "sku", required: true },
    { key: "name", required: true },
    { key: "unit", required: false },
    { key: "category", required: false },
    { key: "location", required: false },
    { key: "quantity", required: false },
    { key: "note", required: false },
  ],
};

const ALIASES: Record<ImportField, string[]> = {
  sku: ["sku", "品番", "itemcode", "code", "partnumber", "part", "品目コード", "商品コード", "コード"],
  name: ["name", "品名", "itemname", "description", "商品名", "名称"],
  unit: ["unit", "単位", "uom"],
  category: ["category", "区分", "分類", "カテゴリ", "カテゴリー"],
  location: ["location", "場所", "保管場所", "棚", "棚番", "ロケーション"],
  barcode: ["barcode", "バーコード", "jan", "janコード", "ean", "upc"],
  quantity: ["quantity", "qty", "数量", "在庫数", "実数", "count"],
  note: ["note", "notes", "memo", "メモ", "備考", "remarks"],
};

const MAX: Record<ImportField, number> = {
  sku: 64,
  name: 120,
  unit: 20,
  category: 60,
  location: 60,
  barcode: 64,
  quantity: 20,
  note: 500,
};

export type ImportMapping = Partial<Record<ImportField, number | null>>;

function normHeader(h: string): string {
  return h
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_\-./()（）]/g, "");
}

export function autoMapping(kind: ImportKind, header: string[]): ImportMapping {
  const mapping: ImportMapping = {};
  const normalized = header.map(normHeader);
  for (const { key } of IMPORT_FIELDS[kind]) {
    const index = normalized.findIndex((h) => ALIASES[key].includes(h));
    mapping[key] = index >= 0 ? index : null;
  }
  return mapping;
}

export interface ImportOptions {
  /** items: "skip" keeps existing items untouched; "update" overwrites the mapped fields. */
  /** lines: "skip" ignores rows whose SKU+location already exists in the session; "add" adds another line. */
  duplicateMode: "skip" | "update" | "add";
  /** "all_or_nothing": any invalid row blocks the whole import. "valid_only": import valid rows, report the rest. */
  errorMode: "all_or_nothing" | "valid_only";
  /** Create categories / locations / units that do not exist yet (listed in the preview). */
  createMissingMasters: boolean;
}

export interface ImportValues {
  sku: string;
  name: string;
  unit: string | null;
  category: string | null;
  location: string | null;
  barcode: string | null;
  quantity: number | null;
  note: string | null;
}

export interface ExistingItem {
  id: string;
  sku: string;
  name: string;
  unit: string;
  categoryName: string | null;
  locationName: string | null;
  barcode: string | null;
  note: string | null;
}

export interface ExistingState {
  items: Map<string, ExistingItem>;
  categories: Set<string>;
  locations: Set<string>;
  units: Set<string>;
  /** lines import only: `${skuKey}\u0000${location}` of live lines in the target session. */
  sessionLineKeys: Set<string>;
}

export interface RowError {
  field: ImportField | "_";
  code: string;
}

export interface PlannedRow {
  line: number;
  action: "insert" | "update" | "skip" | "error";
  values: ImportValues;
  itemId: string | null;
  changes: ImportField[];
  reason: "exists" | "duplicate_in_file" | "unchanged" | null;
  errors: RowError[];
}

export interface ImportPlan {
  kind: ImportKind;
  rows: PlannedRow[];
  counts: { insert: number; update: number; skip: number; error: number };
  newMasters: { categories: string[]; locations: string[]; units: string[] };
  canCommit: boolean;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: this pattern exists to detect control characters
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function lineKey(sku: string, location: string | null): string {
  return `${skuKey(sku)}\u0000${(location ?? "").toLowerCase()}`;
}

export function planImport(
  kind: ImportKind,
  parsed: ParsedCsv,
  mapping: ImportMapping,
  options: ImportOptions,
  existing: ExistingState,
): ImportPlan {
  const fields = IMPORT_FIELDS[kind];
  const rows: PlannedRow[] = [];
  const seen = new Map<string, number>();
  const newMasters = { categories: new Map<string, string>(), locations: new Map<string, string>(), units: new Map<string, string>() };

  const missingRequired = fields.filter((f) => f.required && (mapping[f.key] === null || mapping[f.key] === undefined));

  for (const { line, cells } of parsed.rows) {
    const errors: RowError[] = missingRequired.map((f) => ({ field: f.key, code: "column_not_mapped" }));
    const raw = (field: ImportField): string => {
      const index = mapping[field];
      if (index === null || index === undefined) return "";
      return (cells[index] ?? "").trim();
    };
    const textValue = (field: ImportField): string | null => {
      const v = raw(field);
      if (!v) return null;
      if (CONTROL.test(v)) errors.push({ field, code: "invalid_characters" });
      if (v.length > MAX[field]) errors.push({ field, code: "too_long" });
      return v;
    };
    const values: ImportValues = {
      sku: textValue("sku") ?? "",
      name: textValue("name") ?? "",
      unit: textValue("unit"),
      category: textValue("category"),
      location: textValue("location"),
      barcode: kind === "items" ? textValue("barcode") : null,
      quantity: null,
      note: textValue("note"),
    };
    if (!values.sku) errors.push({ field: "sku", code: "required" });
    if (!values.name) errors.push({ field: "name", code: "required" });

    if (kind === "lines") {
      const q = raw("quantity").normalize("NFKC").replace(/[,\s]/g, "");
      if (q !== "") {
        if (!/^\d{1,9}$/.test(q)) errors.push({ field: "quantity", code: "quantity_invalid" });
        else values.quantity = Number(q);
      }
    }

    const key = values.sku ? (kind === "items" ? skuKey(values.sku) : lineKey(values.sku, values.location)) : "";
    const existingItem = values.sku ? existing.items.get(skuKey(values.sku)) : undefined;
    if (kind === "lines" && !values.unit) {
      if (existingItem) values.unit = existingItem.unit;
      else errors.push({ field: "unit", code: "required" });
    }
    if (kind === "items" && !values.unit) errors.push({ field: "unit", code: "required" });

    // Master references
    const checkMaster = (value: string | null, set: Set<string>, target: Map<string, string>, field: ImportField) => {
      if (!value) return;
      if (set.has(value.toLowerCase())) return;
      if (options.createMissingMasters) target.set(value.toLowerCase(), value);
      else errors.push({ field, code: "unknown_master_value" });
    };
    checkMaster(values.category, existing.categories, newMasters.categories, "category");
    checkMaster(values.location, existing.locations, newMasters.locations, "location");
    checkMaster(values.unit, existing.units, newMasters.units, "unit");

    let action: PlannedRow["action"] = "insert";
    let reason: PlannedRow["reason"] = null;
    let changes: ImportField[] = [];

    if (errors.length > 0) {
      action = "error";
    } else if (seen.has(key)) {
      action = "error";
      reason = "duplicate_in_file";
      errors.push({ field: "sku", code: "duplicate_in_file" });
    } else if (kind === "items" && existingItem) {
      changes = diffItem(existingItem, values);
      if (options.duplicateMode === "update" && changes.length > 0) {
        action = "update";
      } else {
        action = "skip";
        reason = changes.length === 0 ? "unchanged" : "exists";
      }
    } else if (kind === "lines" && existing.sessionLineKeys.has(key) && options.duplicateMode !== "add") {
      action = "skip";
      reason = "exists";
    }
    if (key) seen.set(key, line);

    rows.push({ line, action, values, itemId: existingItem?.id ?? null, changes, reason, errors });
  }

  const counts = {
    insert: rows.filter((r) => r.action === "insert").length,
    update: rows.filter((r) => r.action === "update").length,
    skip: rows.filter((r) => r.action === "skip").length,
    error: rows.filter((r) => r.action === "error").length,
  };
  // New masters are only needed for rows that will actually be written.
  const writing = rows.filter((r) => r.action === "insert" || r.action === "update");
  const used = (pick: (v: ImportValues) => string | null, map: Map<string, string>) =>
    [...map.entries()]
      .filter(([lower]) => writing.some((r) => (pick(r.values) ?? "").toLowerCase() === lower))
      .map(([, original]) => original)
      .sort();
  const writable = counts.insert + counts.update > 0;
  return {
    kind,
    rows,
    counts,
    newMasters: {
      categories: used((v) => v.category, newMasters.categories),
      locations: used((v) => v.location, newMasters.locations),
      units: used((v) => v.unit, newMasters.units),
    },
    canCommit: options.errorMode === "all_or_nothing" ? counts.error === 0 && writable : writable,
  };
}

function diffItem(existing: ExistingItem, v: ImportValues): ImportField[] {
  const changes: ImportField[] = [];
  if (existing.name !== v.name) changes.push("name");
  if (v.unit !== null && existing.unit !== v.unit) changes.push("unit");
  if (v.category !== null && (existing.categoryName ?? "") !== v.category) changes.push("category");
  if (v.location !== null && (existing.locationName ?? "") !== v.location) changes.push("location");
  if (v.barcode !== null && (existing.barcode ?? "") !== v.barcode) changes.push("barcode");
  if (v.note !== null && (existing.note ?? "") !== v.note) changes.push("note");
  return changes;
}

/** Stable digest material of a plan: commit is refused if this changed since the preview. */
export function planFingerprint(plan: ImportPlan): string {
  return JSON.stringify({
    k: plan.kind,
    r: plan.rows.map((r) => [r.line, r.action, r.itemId, r.changes, r.values]),
    m: plan.newMasters,
  });
}

export const TEMPLATES: Record<ImportKind, Record<"ja" | "en", string>> = {
  items: {
    ja: "品番,品名,単位,区分,場所,バーコード,備考\r\nSAMPLE-001,サンプル部品,個,部品,棚A-01,2012345678903,\r\n",
    en: "SKU,Name,Unit,Category,Location,Barcode,Note\r\nSAMPLE-001,Sample part,pcs,Parts,Shelf A-01,2012345678903,\r\n",
  },
  lines: {
    ja: "品番,品名,単位,区分,場所,数量,備考\r\nSAMPLE-001,サンプル部品,個,部品,棚A-01,,数量が空欄の行は「未入力」になります\r\n",
    en: "SKU,Name,Unit,Category,Location,Quantity,Note\r\nSAMPLE-001,Sample part,pcs,Parts,Shelf A-01,,Rows without a quantity are imported as not counted\r\n",
  },
};
