import type { CountLine, CountSession, CustomField } from "./types.ts";

/**
 * Export snapshot format (documented in docs/architecture/export-format.md).
 * The snapshot is stored once; CSV and JSON files are rendered from it, so a re-download always
 * yields exactly the data that was exported, even if master data changes later.
 */
export const EXPORT_FORMAT = "inventory-hub.count-export";
export const EXPORT_SCHEMA_VERSION = 1;

export interface SnapshotLine {
  sku: string;
  name: string;
  category: string | null;
  location: string | null;
  quantity: number | null;
  unit: string;
  note: string | null;
  extra: Record<string, string>;
  countedBy: string | null;
  countedAt: string | null;
  updatedAt: string;
}

export interface ExportSnapshot {
  format: typeof EXPORT_FORMAT;
  schemaVersion: number;
  kind: "final" | "draft";
  exportedAt: string;
  exportedBy: string;
  workspace: { name: string };
  session: { id: string; name: string; status: string; dueDate: string | null; closedAt: string | null };
  customFields: CustomField[];
  summary: { lines: number; counted: number; notCounted: number };
  lines: SnapshotLine[];
}

export function orderedSnapshotLines(lines: CountLine[]): CountLine[] {
  return lines
    .filter((l) => !l.deletedAt)
    .sort((a, b) => a.skuKey.localeCompare(b.skuKey) || (a.location ?? "").localeCompare(b.location ?? "") || a.id.localeCompare(b.id));
}

export function buildSnapshot(input: {
  kind: "final" | "draft";
  exportedAt: string;
  exportedBy: string;
  workspaceName: string;
  session: Pick<CountSession, "id" | "name" | "status" | "dueDate" | "closedAt">;
  customFields: CustomField[];
  lines: CountLine[];
}): ExportSnapshot {
  const live = orderedSnapshotLines(input.lines);
  const counted = live.filter((l) => l.quantity !== null).length;
  return {
    format: EXPORT_FORMAT,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    kind: input.kind,
    exportedAt: input.exportedAt,
    exportedBy: input.exportedBy,
    workspace: { name: input.workspaceName },
    session: {
      id: input.session.id,
      name: input.session.name,
      status: input.session.status,
      dueDate: input.session.dueDate,
      closedAt: input.session.closedAt,
    },
    customFields: input.customFields,
    summary: { lines: live.length, counted, notCounted: live.length - counted },
    lines: live.map((l) => ({
      sku: l.sku,
      name: l.name,
      category: l.category,
      location: l.location,
      quantity: l.quantity,
      unit: l.unit,
      note: l.note,
      extra: pickExtra(l.extra, input.customFields),
      countedBy: l.countedByName,
      countedAt: l.countedAt,
      updatedAt: l.updatedAt,
    })),
  };
}

function pickExtra(extra: Record<string, string>, fields: CustomField[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = extra[f.key];
    if (v) out[f.key] = v;
  }
  return out;
}

/** Deterministic JSON (sorted keys) used for hashing snapshots. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function renderJson(snapshot: ExportSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

const HEADERS = {
  ja: {
    sku: "品番",
    name: "品名",
    category: "区分",
    location: "場所",
    quantity: "数量",
    unit: "単位",
    state: "状態",
    note: "メモ",
    countedBy: "記入者",
    countedAt: "記入日時",
    counted: "入力済み",
    notCounted: "未入力",
  },
  en: {
    sku: "SKU",
    name: "Name",
    category: "Category",
    location: "Location",
    quantity: "Quantity",
    unit: "Unit",
    state: "State",
    note: "Note",
    countedBy: "Counted by",
    countedAt: "Counted at",
    counted: "counted",
    notCounted: "not counted",
  },
} as const;

export interface CsvOptions {
  locale: "ja" | "en";
  /** Prefix a UTF-8 byte order mark so that Microsoft Excel detects the encoding. */
  bom: boolean;
}

/**
 * Neutralises spreadsheet formula injection (CWE-1236): text that a spreadsheet would execute
 * as a formula gets a leading apostrophe. Applied to every text cell, never to numbers.
 */
export function escapeFormula(value: string): string {
  return /^[=+\-@\t\r＝＋－＠]/.test(value) ? `'${value}` : value;
}

export function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function renderCsv(snapshot: ExportSnapshot, options: CsvOptions): string {
  const h = HEADERS[options.locale];
  const header = [
    h.sku,
    h.name,
    h.category,
    h.location,
    h.quantity,
    h.unit,
    h.state,
    h.note,
    ...snapshot.customFields.map((f) => f.label),
    h.countedBy,
    h.countedAt,
  ];
  const rows = snapshot.lines.map((l) => [
    textCell(l.sku),
    textCell(l.name),
    textCell(l.category ?? ""),
    textCell(l.location ?? ""),
    l.quantity === null ? "" : String(l.quantity),
    textCell(l.unit),
    l.quantity === null ? h.notCounted : h.counted,
    textCell(l.note ?? ""),
    ...snapshot.customFields.map((f) => textCell(l.extra[f.key] ?? "")),
    textCell(l.countedBy ?? ""),
    l.countedAt ?? "",
  ]);
  const body = [header.map((c) => csvCell(escapeFormula(c))), ...rows].map((r) => r.join(",")).join("\r\n");
  return `${options.bom ? "\uFEFF" : ""}${body}\r\n`;
}

function textCell(value: string): string {
  return csvCell(escapeFormula(value));
}

export function exportFileName(snapshot: ExportSnapshot, ext: "csv" | "json"): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strips control characters from file names
  const safe = snapshot.session.name.replace(/[\\/:*?"<>|\u0000-\u001F]+/g, "_").slice(0, 60) || "session";
  const stamp = snapshot.exportedAt.slice(0, 16).replace(/[-:T]/g, "");
  return `${safe}_${snapshot.kind}_${stamp}.${ext}`;
}
