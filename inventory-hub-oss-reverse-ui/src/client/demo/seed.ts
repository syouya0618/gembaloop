import { skuKey } from "../../domain/sku.ts";
import type { CountLine, CountSession, Item, MasterEntry } from "../../domain/types.ts";

/**
 * Fictional demo data (no real company, product or person). Shown only in demo mode and
 * stored only in the visitor's browser.
 */
export interface DemoUser {
  id: string;
  name: string;
}

export interface DemoState {
  version: 1;
  locale: "ja" | "en";
  workspace: {
    name: string;
    defaultLocale: "ja" | "en";
    retentionDays: number;
    customFields: { key: string; label: string }[];
    version: number;
  };
  users: DemoUser[];
  categories: MasterEntry[];
  locations: MasterEntry[];
  units: MasterEntry[];
  items: Item[];
  sessions: CountSession[];
  revisions: Record<string, number>;
  lines: (CountLine & { clientRequestId: string | null })[];
  reviews: { sessionId: string; skuKey: string; signature: string; note: string | null; reviewedAt: string; reviewedByName: string }[];
  exports: {
    id: string;
    sessionId: string;
    kind: "final" | "draft";
    createdAt: string;
    createdByName: string;
    snapshot: unknown;
    sha256: string;
    rowCount: number;
  }[];
  audit: {
    id: string;
    occurredAt: string;
    actorLabel: string;
    actorRole: string;
    action: string;
    targetType: string | null;
    targetId: string | null;
    sessionId: string | null;
    details: Record<string, unknown>;
  }[];
  seq: number;
}

const ADMIN = "00000000-0000-4000-8000-000000000001";
const WORKER_A = "00000000-0000-4000-8000-000000000002";
const WORKER_B = "00000000-0000-4000-8000-000000000003";

let n = 0;
function id(): string {
  n += 1;
  return `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
}

function master(names: string[]): MasterEntry[] {
  return names.map((name, i) => ({ id: id(), name, sortOrder: (i + 1) * 10, isActive: true, version: 1 }));
}

function today(hour: number, minute: number): string {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

export function createSeed(locale: "ja" | "en"): DemoState {
  n = 0;
  const ja = locale === "ja";
  const categories = master(ja ? ["完成品", "仕掛品", "貯蔵品", "材料"] : ["Finished goods", "Work in progress", "Supplies", "Materials"]);
  const locations = master(["A-01", "A-02", "A-03", "B-01", "B-02", "B-03", "B-04", "C-01", "C-02", "C-03"]);
  const units = master(ja ? ["個", "枚", "本", "箱", "セット", "kg"] : ["pcs", "sheets", "bars", "boxes", "sets", "kg"]);
  const [fin, wip, sup, mat] = categories.map((c) => c.name) as [string, string, string, string];
  const [pcs, sheet] = units.map((u) => u.name) as [string, string];
  const users: DemoUser[] = [
    { id: ADMIN, name: ja ? "デモ管理者" : "Demo admin" },
    { id: WORKER_A, name: ja ? "作業者 A" : "Worker A" },
    { id: WORKER_B, name: ja ? "作業者 B" : "Worker B" },
  ];
  // Rows of the approved design mock (fictional).
  const rows: [string, string, string, string, number | null, string, [number, number] | null, string][] = [
    ["A-1024", ja ? "マウントブラケット" : "Mounting bracket", fin, "A-01", 128, pcs, [9, 42], WORKER_A],
    ["P-2108", ja ? "スペーサー M6" : "Spacer M6", sup, "B-03", 240, pcs, [9, 38], WORKER_B],
    ["M-0082", ja ? "アルミプレート 3mm" : "Aluminium plate 3mm", mat, "C-02", 18, sheet, [9, 31], WORKER_A],
    ["A-1030", ja ? "固定プレート" : "Fixing plate", wip, "A-02", 64, pcs, [9, 26], WORKER_B],
    ["B-0720", ja ? "六角ボルト M8" : "Hex bolt M8", sup, "B-01", null, pcs, null, WORKER_A],
    ["A-1024", ja ? "マウントブラケット" : "Mounting bracket", fin, "A-03", 32, pcs, [9, 20], WORKER_B],
    ["M-0090", ja ? "ステンレス板 2mm" : "Stainless sheet 2mm", mat, "C-01", null, sheet, null, WORKER_A],
    ["P-2110", ja ? "ワッシャー M6" : "Washer M6", sup, "B-02", 180, pcs, [9, 12], WORKER_B],
    ["A-1042", ja ? "フレームパネル" : "Frame panel", wip, "A-02", 56, pcs, [9, 8], WORKER_A],
    ["B-0720", ja ? "六角ボルト M8" : "Hex bolt M8", sup, "B-04", null, pcs, null, WORKER_B],
    ["A-1045", ja ? "カバープレート" : "Cover plate", fin, "A-01", 75, pcs, [8, 59], WORKER_A],
    ["M-0092", ja ? "鋼板 1.6mm" : "Steel sheet 1.6mm", mat, "C-03", 0, sheet, [8, 54], WORKER_B],
  ];
  const items: Item[] = [];
  for (const [sku, name, category, location, , unit] of rows) {
    if (items.some((i) => i.sku === sku)) continue;
    const cat = categories.find((c) => c.name === category) ?? null;
    const loc = locations.find((l) => l.name === location) ?? null;
    items.push({
      id: id(),
      sku,
      name,
      unit,
      categoryId: cat?.id ?? null,
      categoryName: cat?.name ?? null,
      locationId: loc?.id ?? null,
      locationName: loc?.name ?? null,
      barcode: null,
      note: null,
      isActive: true,
      sortOrder: (items.length + 1) * 10,
      version: 1,
    });
  }
  const created = new Date();
  created.setDate(created.getDate() - 1);
  const due = new Date();
  due.setDate(due.getDate() + 2);
  const prev = new Date();
  prev.setMonth(prev.getMonth() - 1);
  const current: CountSession = {
    id: id(),
    name: ja
      ? `${created.getFullYear()}年${created.getMonth() + 1}月 棚卸し`
      : `Stock-take ${created.toLocaleString("en-GB", { month: "long" })} ${created.getFullYear()}`,
    status: "active",
    dueDate: due.toISOString().slice(0, 10),
    note: null,
    createdAt: created.toISOString(),
    createdByName: users[0]?.name ?? null,
    closedAt: null,
    exportedAt: null,
    deletedAt: null,
    deleteReason: null,
    version: 1,
  };
  const past: CountSession = {
    id: id(),
    name: ja
      ? `${prev.getFullYear()}年${prev.getMonth() + 1}月 棚卸し`
      : `Stock-take ${prev.toLocaleString("en-GB", { month: "long" })} ${prev.getFullYear()}`,
    status: "exported",
    dueDate: null,
    note: null,
    createdAt: prev.toISOString(),
    createdByName: users[0]?.name ?? null,
    closedAt: prev.toISOString(),
    exportedAt: prev.toISOString(),
    deletedAt: null,
    deleteReason: null,
    version: 4,
  };
  const name = (uid: string) => users.find((u) => u.id === uid)?.name ?? null;
  const lines = rows.map(([sku, itemName, category, location, quantity, unit, time, who]) => {
    const t = time ? today(time[0], time[1]) : created.toISOString();
    return {
      id: id(),
      sessionId: current.id,
      itemId: items.find((i) => i.sku === sku)?.id ?? null,
      sku,
      skuKey: skuKey(sku),
      name: itemName,
      category,
      location,
      unit,
      quantity,
      note: null,
      extra: {},
      origin: "planned" as const,
      createdById: ADMIN,
      createdByName: name(ADMIN),
      countedByName: quantity === null ? null : name(who),
      countedAt: quantity === null ? null : t,
      updatedAt: t,
      updatedByName: quantity === null ? name(ADMIN) : name(who),
      version: quantity === null ? 1 : 2,
      deletedAt: null,
      deletedById: null,
      deletedByName: null,
      clientRequestId: null,
    };
  });
  return {
    version: 1,
    locale,
    workspace: { name: "Workshop A", defaultLocale: locale, retentionDays: 30, customFields: [], version: 1 },
    users,
    categories,
    locations,
    units,
    items,
    sessions: [current, past],
    revisions: { [current.id]: 0, [past.id]: 0 },
    lines,
    reviews: [],
    exports: [],
    audit: [],
    seq: 0,
  };
}

export const DEMO_ADMIN_ID = ADMIN;
