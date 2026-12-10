import type { CountLine, CountSession, LineOrigin, SessionStatus } from "../../domain/types.ts";
import { iso, isoRequired } from "./common.ts";

/** SQL select lists + mappers so every endpoint returns identical shapes. */

export const SESSION_COLUMNS = `
  s.id, s.name, s.status, s.due_date::text AS due_date, s.note, s.created_at,
  cu.display_name AS created_by_name, s.closed_at, s.exported_at, s.deleted_at, s.delete_reason, s.version`;

export const SESSION_FROM = `
  count_sessions s
  LEFT JOIN user_directory cu ON cu.id = s.created_by`;

export interface SessionRow {
  id: string;
  name: string;
  status: SessionStatus;
  due_date: string | null;
  note: string | null;
  created_at: unknown;
  created_by_name: string | null;
  closed_at: unknown;
  exported_at: unknown;
  deleted_at: unknown;
  delete_reason: string | null;
  version: number;
}

export function toSession(r: SessionRow): CountSession {
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    dueDate: r.due_date,
    note: r.note,
    createdAt: isoRequired(r.created_at),
    createdByName: r.created_by_name,
    closedAt: iso(r.closed_at),
    exportedAt: iso(r.exported_at),
    deletedAt: iso(r.deleted_at),
    deleteReason: r.delete_reason,
    version: r.version,
  };
}

export const LINE_COLUMNS = `
  l.id, l.session_id, l.item_id, l.sku, l.sku_key, l.name, l.category, l.location, l.unit, l.quantity,
  l.note, l.extra, l.origin, l.created_by, cu.display_name AS created_by_name,
  qu.display_name AS counted_by_name, l.counted_at, l.updated_at, uu.display_name AS updated_by_name,
  l.version, l.deleted_at, l.deleted_by, du.display_name AS deleted_by_name`;

export const LINE_FROM = `
  count_lines l
  LEFT JOIN user_directory cu ON cu.id = l.created_by
  LEFT JOIN user_directory qu ON qu.id = l.counted_by
  LEFT JOIN user_directory uu ON uu.id = l.updated_by
  LEFT JOIN user_directory du ON du.id = l.deleted_by`;

export interface LineRow {
  id: string;
  session_id: string;
  item_id: string | null;
  sku: string;
  sku_key: string;
  name: string;
  category: string | null;
  location: string | null;
  unit: string;
  quantity: number | null;
  note: string | null;
  extra: Record<string, string> | null;
  origin: LineOrigin;
  created_by: string;
  created_by_name: string | null;
  counted_by_name: string | null;
  counted_at: unknown;
  updated_at: unknown;
  updated_by_name: string | null;
  version: number;
  deleted_at: unknown;
  deleted_by: string | null;
  deleted_by_name: string | null;
}

export function toLine(r: LineRow): CountLine {
  return {
    id: r.id,
    sessionId: r.session_id,
    itemId: r.item_id,
    sku: r.sku,
    skuKey: r.sku_key,
    name: r.name,
    category: r.category,
    location: r.location,
    unit: r.unit,
    quantity: r.quantity,
    note: r.note,
    extra: r.extra ?? {},
    origin: r.origin,
    createdById: r.created_by,
    createdByName: r.created_by_name,
    countedByName: r.counted_by_name,
    countedAt: iso(r.counted_at),
    updatedAt: isoRequired(r.updated_at),
    updatedByName: r.updated_by_name,
    version: r.version,
    deletedAt: iso(r.deleted_at),
    deletedById: r.deleted_by,
    deletedByName: r.deleted_by_name,
  };
}
