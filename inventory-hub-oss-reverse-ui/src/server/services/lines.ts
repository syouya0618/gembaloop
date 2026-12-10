import type { z } from "zod";
import { skuKey } from "../../domain/sku.ts";
import type { CountLine, CustomField, Page } from "../../domain/types.ts";
import type { CreateLineInput, lineQueryInput, UpdateLineInput } from "../../domain/validation.ts";
import { AppError, conflict, notFound } from "../errors.ts";
import { audit, type Ctx, likeEscape, requireRole, requireUser } from "./common.ts";
import { LINE_COLUMNS, LINE_FROM, type LineRow, toLine } from "./rows.ts";
import { getWorkspace } from "./workspace.ts";

export const NO_VALUE = "__none__";

export async function listLines(ctx: Ctx, sessionId: string, query: z.infer<typeof lineQueryInput>): Promise<Page<CountLine>> {
  requireUser(ctx);
  const q = query.q ? likeEscape(query.q.normalize("NFKC")) : null;
  const params: unknown[] = [
    sessionId,
    q,
    q ? q.toUpperCase() : null,
    query.category ?? null,
    query.location ?? null,
    query.state,
    query.pageSize,
    (query.page - 1) * query.pageSize,
    NO_VALUE,
  ];
  const r = await ctx.sql.query<LineRow & { total_count: number }>(
    `SELECT ${LINE_COLUMNS}, count(*) OVER ()::int AS total_count
       FROM ${LINE_FROM}
      WHERE l.session_id = $1 AND l.deleted_at IS NULL
        AND ($2::text IS NULL OR l.sku_key LIKE '%' || $3 || '%' ESCAPE '\\' OR l.name ILIKE '%' || $2 || '%' ESCAPE '\\')
        AND ($4::text IS NULL OR ($4 = $9 AND l.category IS NULL) OR l.category = $4)
        AND ($5::text IS NULL OR ($5 = $9 AND l.location IS NULL) OR l.location = $5)
        AND ($6 = 'all' OR ($6 = 'pending' AND l.quantity IS NULL) OR ($6 = 'counted' AND l.quantity IS NOT NULL))
      ORDER BY l.sku_key, l.location NULLS FIRST, l.created_at, l.id
      LIMIT $7 OFFSET $8`,
    params,
  );
  return {
    items: r.rows.map(toLine),
    total: r.rows[0]?.total_count ?? (query.page > 1 ? await countLines(ctx, sessionId) : 0),
    page: query.page,
    pageSize: query.pageSize,
  };
}

async function countLines(ctx: Ctx, sessionId: string): Promise<number> {
  const r = await ctx.sql.query<{ n: number }>("SELECT count(*)::int AS n FROM count_lines WHERE session_id = $1 AND deleted_at IS NULL", [
    sessionId,
  ]);
  return r.rows[0]?.n ?? 0;
}

export async function recentLines(ctx: Ctx, sessionId: string, limit = 6): Promise<CountLine[]> {
  requireUser(ctx);
  const r = await ctx.sql.query<LineRow>(
    `SELECT ${LINE_COLUMNS} FROM ${LINE_FROM}
      WHERE l.session_id = $1 AND l.deleted_at IS NULL
      ORDER BY l.updated_at DESC, l.id LIMIT $2`,
    [sessionId, limit],
  );
  return r.rows.map(toLine);
}

export async function listDeletedLines(ctx: Ctx, sessionId: string): Promise<CountLine[]> {
  requireUser(ctx);
  const r = await ctx.sql.query<LineRow>(
    `SELECT ${LINE_COLUMNS} FROM ${LINE_FROM}
      WHERE l.session_id = $1 AND l.deleted_at IS NOT NULL
      ORDER BY l.deleted_at DESC LIMIT 500`,
    [sessionId],
  );
  return r.rows.map(toLine);
}

export async function getLine(ctx: Ctx, id: string): Promise<CountLine> {
  requireUser(ctx);
  const r = await ctx.sql.query<LineRow>(`SELECT ${LINE_COLUMNS} FROM ${LINE_FROM} WHERE l.id = $1`, [id]);
  const row = r.rows[0];
  if (!row) throw notFound("line_not_found");
  return toLine(row);
}

/**
 * Custom field values for a write.
 * - New lines accept only fields configured in the workspace settings.
 * - Edits of existing lines start from the stored values: a key that is not sent keeps its value (a tab with older
 *   workspace settings must not erase a field it does not know), an empty string clears it, and keys of fields that
 *   were removed from the settings are ignored in the input but kept in storage (no longer shown or exported, never
 *   destroyed). Removing a field therefore never blocks editing lines that have a value for it.
 */
function cleanExtra(
  extra: Record<string, string>,
  fields: CustomField[],
  stored: Record<string, string> | null = null,
): Record<string, string> {
  const allowed = new Set(fields.map((f) => f.key));
  const out: Record<string, string> = stored ? { ...stored } : {};
  for (const [k, v] of Object.entries(extra)) {
    if (!allowed.has(k)) {
      // The form re-sends stored values of removed fields unchanged; anything else (a value typed into a field that
      // was removed meanwhile) is refused instead of being dropped silently.
      if (stored && (stored[k] ?? "") === v) continue;
      throw new AppError(422, "validation", "validation", { [`extra.${k}`]: "unknown_field" });
    }
    if (v) out[k] = v;
    else delete out[k];
  }
  return fitExtraBudget(out, allowed);
}

/** Below the database limit (pg_column_size(extra) <= 4096) with room for the JSONB overhead. */
const EXTRA_BUDGET_BYTES = 3800;

/**
 * Kept values of removed fields must never make a line impossible to save: they are dropped first when the total
 * would exceed the limit (they are not shown or exported any more). If the configured fields alone are too large,
 * the request is refused with a clear field error.
 */
function fitExtraBudget(extra: Record<string, string>, allowed: Set<string>): Record<string, string> {
  const size = (e: Record<string, string>) => Buffer.byteLength(JSON.stringify(e), "utf8");
  if (size(extra) <= EXTRA_BUDGET_BYTES) return extra;
  const configuredOnly = Object.fromEntries(Object.entries(extra).filter(([k]) => allowed.has(k)));
  if (size(configuredOnly) <= EXTRA_BUDGET_BYTES) return configuredOnly;
  throw new AppError(422, "validation", "validation", { extra: "too_long" });
}

async function sameSkuCount(ctx: Ctx, sessionId: string, sku: string, excludeId: string | null): Promise<number> {
  const r = await ctx.sql.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM count_lines WHERE session_id = $1 AND sku_key = $2 AND deleted_at IS NULL AND id IS DISTINCT FROM $3::uuid",
    [sessionId, skuKey(sku), excludeId],
  );
  return r.rows[0]?.n ?? 0;
}

export interface SaveResult {
  line: CountLine;
  /** Other live lines with the same SKU (warning only; never blocks saving). */
  sameSku: number;
  /** True when the request was a retry of an already stored create. */
  replayed: boolean;
}

/**
 * Creates a line. Retrying with the same clientRequestId returns the line created the first
 * time instead of a duplicate (safe against double taps and lost responses).
 */
export async function createLine(ctx: Ctx, sessionId: string, input: CreateLineInput): Promise<SaveResult> {
  requireRole(ctx, "admin", "worker");
  // A retry of a request that already succeeded returns the stored line (even if the session
  // was closed in the meantime) instead of failing or creating a second line.
  const previous = await ctx.sql.query<{ id: string }>("SELECT id FROM count_lines WHERE session_id = $1 AND client_request_id = $2", [
    sessionId,
    input.clientRequestId,
  ]);
  const previousId = previous.rows[0]?.id;
  if (previousId) {
    const line = await getLine(ctx, previousId);
    return { line, sameSku: await sameSkuCount(ctx, sessionId, line.sku, line.id), replayed: true };
  }
  const ws = await getWorkspace(ctx);
  const extra = cleanExtra(input.extra, ws.customFields);
  const r = await ctx.sql.query<{ id: string }>(
    `INSERT INTO count_lines (session_id, item_id, sku, name, category, location, unit, quantity, note, extra, origin, client_request_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, 'manual', $11, ih_current_user_id())
     ON CONFLICT (session_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
     RETURNING id`,
    [
      sessionId,
      input.itemId,
      input.sku,
      input.name,
      input.category,
      input.location,
      input.unit,
      input.quantity,
      input.note,
      JSON.stringify(extra),
      input.clientRequestId,
    ],
  );
  let id = r.rows[0]?.id;
  const replayed = !id;
  if (!id) {
    const existing = await ctx.sql.query<{ id: string }>("SELECT id FROM count_lines WHERE session_id = $1 AND client_request_id = $2", [
      sessionId,
      input.clientRequestId,
    ]);
    id = existing.rows[0]?.id;
    if (!id) throw new AppError(409, "retry");
  } else {
    await audit(
      ctx,
      "line.create",
      { type: "line", id, sessionId },
      {
        sku: input.sku,
        quantity: input.quantity,
        location: input.location,
      },
    );
  }
  const line = await getLine(ctx, id);
  return { line, sameSku: await sameSkuCount(ctx, sessionId, line.sku, line.id), replayed };
}

async function explainNoUpdate(ctx: Ctx, id: string, expectedVersion: number): Promise<never> {
  const current = await getLine(ctx, id).catch(() => null);
  if (!current) throw notFound("line_not_found");
  if (current.deletedAt) throw conflict("line_deleted", { current });
  if (current.version !== expectedVersion) throw conflict("version_conflict", { current });
  throw new AppError(403, "forbidden");
}

const TRACKED: (keyof CountLine)[] = ["sku", "name", "category", "location", "unit", "quantity", "note", "extra"];

/**
 * Changed columns for the audit log. Custom fields are listed as [{field, from, to}] so that admin-defined keys
 * end up as values, never as JSON keys (the audit log rejects secret-like key names).
 */
function diff(before: CountLine, after: CountLine) {
  const changes: Record<string, unknown> = {};
  for (const key of TRACKED) {
    if (key === "extra") {
      const fields = [...new Set([...Object.keys(before.extra), ...Object.keys(after.extra)])].sort();
      const extra = fields
        .filter((f) => (before.extra[f] ?? null) !== (after.extra[f] ?? null))
        .map((f) => ({ field: f, from: before.extra[f] ?? null, to: after.extra[f] ?? null }));
      if (extra.length > 0) changes.extra = extra;
      continue;
    }
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes[key] = { from: before[key], to: after[key] };
  }
  return changes;
}

/** Full edit with optimistic concurrency: a stale expectedVersion never overwrites newer data. */
export async function updateLine(ctx: Ctx, id: string, input: UpdateLineInput): Promise<SaveResult> {
  requireRole(ctx, "admin", "worker");
  const before = await getLine(ctx, id);
  const ws = await getWorkspace(ctx);
  const extra = cleanExtra(input.extra, ws.customFields, before.extra);
  const r = await ctx.sql.query(
    `UPDATE count_lines
        SET item_id = $3, sku = $4, name = $5, category = $6, location = $7, unit = $8, quantity = $9, note = $10, extra = $11::jsonb
      WHERE id = $1 AND version = $2 AND deleted_at IS NULL`,
    [
      id,
      input.expectedVersion,
      input.itemId,
      input.sku,
      input.name,
      input.category,
      input.location,
      input.unit,
      input.quantity,
      input.note,
      JSON.stringify(extra),
    ],
  );
  if (r.rowCount === 0) await explainNoUpdate(ctx, id, input.expectedVersion);
  const line = await getLine(ctx, id);
  await audit(
    ctx,
    "line.update",
    { type: "line", id, sessionId: line.sessionId },
    {
      changes: diff(before, line),
      cross_user_edit: before.createdById !== ctx.me?.id,
    },
  );
  return { line, sameSku: await sameSkuCount(ctx, line.sessionId, line.sku, line.id), replayed: false };
}

export async function setQuantity(ctx: Ctx, id: string, input: { quantity: number | null; expectedVersion: number }): Promise<SaveResult> {
  requireRole(ctx, "admin", "worker");
  const before = await getLine(ctx, id);
  const r = await ctx.sql.query("UPDATE count_lines SET quantity = $3 WHERE id = $1 AND version = $2 AND deleted_at IS NULL", [
    id,
    input.expectedVersion,
    input.quantity,
  ]);
  if (r.rowCount === 0) await explainNoUpdate(ctx, id, input.expectedVersion);
  const line = await getLine(ctx, id);
  await audit(
    ctx,
    "line.update",
    { type: "line", id, sessionId: line.sessionId },
    {
      changes: diff(before, line),
      cross_user_edit: before.createdById !== ctx.me?.id,
    },
  );
  return { line, sameSku: 0, replayed: false };
}

export async function deleteLine(ctx: Ctx, id: string, expectedVersion: number): Promise<CountLine> {
  requireRole(ctx, "admin", "worker");
  const before = await getLine(ctx, id);
  const r = await ctx.sql.query(
    "UPDATE count_lines SET deleted_at = now(), deleted_by = ih_current_user_id() WHERE id = $1 AND version = $2 AND deleted_at IS NULL",
    [id, expectedVersion],
  );
  if (r.rowCount === 0) await explainNoUpdate(ctx, id, expectedVersion);
  await audit(
    ctx,
    "line.delete",
    { type: "line", id, sessionId: before.sessionId },
    {
      sku: before.sku,
      quantity: before.quantity,
      location: before.location,
      cross_user_edit: before.createdById !== ctx.me?.id,
    },
  );
  return getLine(ctx, id);
}

export async function restoreLine(ctx: Ctx, id: string): Promise<CountLine> {
  requireRole(ctx, "admin", "worker");
  const before = await getLine(ctx, id);
  if (!before.deletedAt) throw conflict("not_deleted", { current: before });
  const r = await ctx.sql.query("UPDATE count_lines SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 AND deleted_at IS NOT NULL", [
    id,
  ]);
  if (r.rowCount === 0) throw conflict("version_conflict", { current: await getLine(ctx, id) });
  await audit(ctx, "line.restore", { type: "line", id, sessionId: before.sessionId }, { sku: before.sku });
  return getLine(ctx, id);
}

/** Barcode / SKU lookup: matching master item plus lines of the session that already use it. */
export async function lookupCode(ctx: Ctx, sessionId: string, code: string) {
  requireUser(ctx);
  const key = skuKey(code);
  const item = await ctx.sql.query<{
    id: string;
    sku: string;
    name: string;
    unit: string;
    category: string | null;
    location: string | null;
    is_active: boolean;
  }>(
    `SELECT i.id, i.sku, i.name, i.unit, c.name AS category, lo.name AS location, i.is_active
       FROM items i LEFT JOIN categories c ON c.id = i.category_id LEFT JOIN locations lo ON lo.id = i.location_id
      WHERE i.barcode = $1 OR i.sku_key = $2
      ORDER BY (i.barcode = $1) DESC, i.is_active DESC LIMIT 1`,
    [code.trim(), key],
  );
  const found = item.rows[0] ?? null;
  const lines = await ctx.sql.query<LineRow>(
    `SELECT ${LINE_COLUMNS} FROM ${LINE_FROM}
      WHERE l.session_id = $1 AND l.deleted_at IS NULL AND l.sku_key = $2
      ORDER BY l.location NULLS FIRST LIMIT 20`,
    [sessionId, found ? skuKey(found.sku) : key],
  );
  return {
    code,
    item: found
      ? {
          id: found.id,
          sku: found.sku,
          name: found.name,
          unit: found.unit,
          category: found.category,
          location: found.location,
          isActive: found.is_active,
        }
      : null,
    lines: lines.rows.map(toLine),
  };
}
