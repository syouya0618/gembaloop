import { createHash } from "node:crypto";
import type { z } from "zod";
import type { Item, MasterEntry, Page } from "../../domain/types.ts";
import type { itemInput, itemUpdateInput, MasterKind } from "../../domain/validation.ts";
import { AppError, conflict, notFound } from "../errors.ts";
import { audit, type Ctx, likeEscape, requireRole, requireUser } from "./common.ts";

const TABLE: Record<MasterKind, string> = { categories: "categories", locations: "locations", units: "units" };

export async function listMaster(ctx: Ctx, kind: MasterKind, includeInactive: boolean): Promise<MasterEntry[]> {
  requireUser(ctx);
  const r = await ctx.sql.query<{ id: string; name: string; sort_order: number; is_active: boolean; version: number }>(
    `SELECT id, name, sort_order, is_active, version FROM ${TABLE[kind]}
      WHERE ($1 OR is_active) ORDER BY sort_order, lower(name)`,
    [includeInactive && ctx.me.role === "admin"],
  );
  return r.rows.map((row) => ({
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    version: row.version,
  }));
}

export async function createMaster(ctx: Ctx, kind: MasterKind, input: { name: string; isActive: boolean }): Promise<MasterEntry> {
  requireRole(ctx, "admin");
  if (kind === "units" && input.name.length > 20) {
    throw new AppError(422, "validation", "validation", { name: "too_long" });
  }
  const r = await ctx.sql.query<{ id: string }>(
    `INSERT INTO ${TABLE[kind]} (name, is_active, sort_order)
     VALUES ($1, $2, coalesce((SELECT max(sort_order) FROM ${TABLE[kind]}), 0) + 10)
     RETURNING id`,
    [input.name, input.isActive],
  );
  const id = r.rows[0]?.id as string;
  await audit(ctx, "master.create", { type: kind, id }, { name: input.name });
  const list = await listMaster(ctx, kind, true);
  return list.find((m) => m.id === id) as MasterEntry;
}

export async function updateMaster(
  ctx: Ctx,
  kind: MasterKind,
  id: string,
  input: { name: string; isActive: boolean; expectedVersion: number },
): Promise<MasterEntry> {
  requireRole(ctx, "admin");
  const before = (await listMaster(ctx, kind, true)).find((m) => m.id === id);
  if (!before) throw notFound();
  const r = await ctx.sql.query(`UPDATE ${TABLE[kind]} SET name = $3, is_active = $4 WHERE id = $1 AND version = $2`, [
    id,
    input.expectedVersion,
    input.name,
    input.isActive,
  ]);
  if (r.rowCount === 0) throw conflict("version_conflict", { current: before });
  await audit(
    ctx,
    "master.update",
    { type: kind, id },
    {
      before: { name: before.name, is_active: before.isActive },
      after: { name: input.name, is_active: input.isActive },
    },
  );
  return (await listMaster(ctx, kind, true)).find((m) => m.id === id) as MasterEntry;
}

/** Saves a new display order. Every id of the master must be listed exactly once. */
export async function reorderMaster(ctx: Ctx, kind: MasterKind, ids: string[]): Promise<MasterEntry[]> {
  requireRole(ctx, "admin");
  const current = await listMaster(ctx, kind, true);
  const known = new Set(current.map((m) => m.id));
  if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every((id) => known.has(id))) {
    throw conflict("reorder_mismatch");
  }
  for (const [index, id] of ids.entries()) {
    await ctx.sql.query(`UPDATE ${TABLE[kind]} SET sort_order = $2 WHERE id = $1 AND sort_order <> $2`, [id, (index + 1) * 10]);
  }
  // The audit row stays small (16 KB limit) however long the list is: count + digest of the new order.
  await audit(
    ctx,
    "master.reorder",
    { type: kind },
    { count: ids.length, order_sha256: createHash("sha256").update(ids.join(",")).digest("hex") },
  );
  return listMaster(ctx, kind, true);
}

const ITEM_COLUMNS = `i.id, i.sku, i.name, i.unit, i.category_id, c.name AS category_name, i.location_id,
  lo.name AS location_name, i.barcode, i.note, i.is_active, i.sort_order, i.version`;
const ITEM_FROM = `items i LEFT JOIN categories c ON c.id = i.category_id LEFT JOIN locations lo ON lo.id = i.location_id`;

interface ItemRow {
  id: string;
  sku: string;
  name: string;
  unit: string;
  category_id: string | null;
  category_name: string | null;
  location_id: string | null;
  location_name: string | null;
  barcode: string | null;
  note: string | null;
  is_active: boolean;
  sort_order: number;
  version: number;
}

function toItem(r: ItemRow): Item {
  return {
    id: r.id,
    sku: r.sku,
    name: r.name,
    unit: r.unit,
    categoryId: r.category_id,
    categoryName: r.category_name,
    locationId: r.location_id,
    locationName: r.location_name,
    barcode: r.barcode,
    note: r.note,
    isActive: r.is_active,
    sortOrder: r.sort_order,
    version: r.version,
  };
}

export async function listItems(
  ctx: Ctx,
  query: { q?: string; includeInactive: boolean; page: number; pageSize: number },
): Promise<Page<Item>> {
  requireUser(ctx);
  const q = query.q ? likeEscape(query.q.normalize("NFKC")) : null;
  const r = await ctx.sql.query<ItemRow & { total_count: number }>(
    `SELECT ${ITEM_COLUMNS}, count(*) OVER ()::int AS total_count FROM ${ITEM_FROM}
      WHERE ($1 OR i.is_active)
        AND ($2::text IS NULL OR i.sku_key LIKE '%' || upper($2) || '%' ESCAPE '\\'
             OR i.name ILIKE '%' || $2 || '%' ESCAPE '\\' OR i.barcode = $5)
      ORDER BY i.sort_order, i.sku_key LIMIT $3 OFFSET $4`,
    // $5: exact barcode match uses the raw text (LIKE escaping would break codes containing _ % or \).
    [query.includeInactive && ctx.me.role === "admin", q, query.pageSize, (query.page - 1) * query.pageSize, query.q?.trim() || null],
  );
  return {
    items: r.rows.map(toItem),
    total: r.rows[0]?.total_count ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

async function getItem(ctx: Ctx, id: string): Promise<Item> {
  const r = await ctx.sql.query<ItemRow>(`SELECT ${ITEM_COLUMNS} FROM ${ITEM_FROM} WHERE i.id = $1`, [id]);
  const row = r.rows[0];
  if (!row) throw notFound();
  return toItem(row);
}

export async function createItem(ctx: Ctx, input: z.infer<typeof itemInput>): Promise<Item> {
  requireRole(ctx, "admin");
  const r = await ctx.sql.query<{ id: string }>(
    `INSERT INTO items (sku, sku_key, name, unit, category_id, location_id, barcode, note, is_active, sort_order)
     VALUES ($1, '', $2, $3, $4, $5, $6, $7, $8, coalesce((SELECT max(sort_order) FROM items), 0) + 10) RETURNING id`,
    [input.sku, input.name, input.unit, input.categoryId, input.locationId, input.barcode, input.note, input.isActive],
  );
  const id = r.rows[0]?.id as string;
  await audit(ctx, "item.create", { type: "item", id }, { sku: input.sku, name: input.name });
  return getItem(ctx, id);
}

export async function updateItem(ctx: Ctx, id: string, input: z.infer<typeof itemUpdateInput>): Promise<Item> {
  requireRole(ctx, "admin");
  const before = await getItem(ctx, id);
  const r = await ctx.sql.query(
    `UPDATE items SET sku = $3, name = $4, unit = $5, category_id = $6, location_id = $7, barcode = $8, note = $9, is_active = $10
      WHERE id = $1 AND version = $2`,
    [
      id,
      input.expectedVersion,
      input.sku,
      input.name,
      input.unit,
      input.categoryId,
      input.locationId,
      input.barcode,
      input.note,
      input.isActive,
    ],
  );
  if (r.rowCount === 0) throw conflict("version_conflict", { current: before });
  const after = await getItem(ctx, id);
  await audit(
    ctx,
    "item.update",
    { type: "item", id },
    {
      before: { sku: before.sku, name: before.name, unit: before.unit, is_active: before.isActive },
      after: { sku: after.sku, name: after.name, unit: after.unit, is_active: after.isActive },
    },
  );
  return after;
}
