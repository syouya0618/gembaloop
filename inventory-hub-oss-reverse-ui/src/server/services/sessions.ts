import type { z } from "zod";
import { groupDuplicates } from "../../domain/duplicates.ts";
import { progressPercent } from "../../domain/stats.ts";
import type { CountLine, CountSession, GroupProgress, SessionStats } from "../../domain/types.ts";
import type { createSessionInput, updateSessionInput } from "../../domain/validation.ts";
import { AppError, conflict, notFound } from "../errors.ts";
import { audit, type Ctx, iso, requireRole, requireUser } from "./common.ts";
import { loadReviews } from "./duplicates.ts";
import { LINE_COLUMNS, LINE_FROM, type LineRow, SESSION_COLUMNS, SESSION_FROM, type SessionRow, toLine, toSession } from "./rows.ts";

export interface SessionListEntry extends CountSession {
  lineCount: number;
  countedCount: number;
}

export async function listSessions(ctx: Ctx, options: { includeDeleted: boolean }): Promise<SessionListEntry[]> {
  requireUser(ctx);
  const includeDeleted = options.includeDeleted && ctx.me.role === "admin";
  const r = await ctx.sql.query<SessionRow & { line_count: number; counted_count: number }>(
    `SELECT ${SESSION_COLUMNS},
            (SELECT count(*)::int FROM count_lines l WHERE l.session_id = s.id AND l.deleted_at IS NULL) AS line_count,
            (SELECT count(l.quantity)::int FROM count_lines l WHERE l.session_id = s.id AND l.deleted_at IS NULL) AS counted_count
       FROM ${SESSION_FROM}
      WHERE ($1 OR s.deleted_at IS NULL)
      ORDER BY s.deleted_at IS NOT NULL, s.created_at DESC
      LIMIT 200`,
    [includeDeleted],
  );
  return r.rows.map((row) => ({ ...toSession(row), lineCount: row.line_count, countedCount: row.counted_count }));
}

export async function getSession(ctx: Ctx, id: string, options: { allowDeleted?: boolean } = {}): Promise<CountSession> {
  requireUser(ctx);
  const r = await ctx.sql.query<SessionRow>(`SELECT ${SESSION_COLUMNS} FROM ${SESSION_FROM} WHERE s.id = $1`, [id]);
  const row = r.rows[0];
  if (!row || (row.deleted_at && !options.allowDeleted)) throw notFound("session_not_found");
  return toSession(row);
}

export async function createSession(ctx: Ctx, input: z.infer<typeof createSessionInput>): Promise<CountSession> {
  requireRole(ctx, "admin");
  const r = await ctx.sql.query<{ id: string }>(
    "INSERT INTO count_sessions (name, due_date, note, created_by) VALUES ($1, $2::date, $3, ih_current_user_id()) RETURNING id",
    [input.name, input.dueDate, input.note],
  );
  const id = r.rows[0]?.id as string;
  let prepared = 0;
  if (input.prepare === "items") {
    const p = await ctx.sql.query(
      `INSERT INTO count_lines (session_id, item_id, sku, name, category, location, ofl_location_id, unit, quantity, origin, created_by)
       SELECT $1, i.id, i.sku, i.name, c.name, lo.name, lo.id, i.unit, NULL, 'planned', ih_current_user_id()
         FROM items i
         LEFT JOIN categories c ON c.id = i.category_id
         LEFT JOIN locations lo ON lo.id = i.location_id
        WHERE i.is_active
        ORDER BY i.sort_order, i.sku_key`,
      [id],
    );
    prepared = p.rowCount;
  }
  await audit(
    ctx,
    "session.create",
    { type: "session", id, sessionId: id },
    {
      name: input.name,
      due_date: input.dueDate,
      prepared_lines: prepared,
    },
  );
  return getSession(ctx, id);
}

export async function updateSession(ctx: Ctx, id: string, input: z.infer<typeof updateSessionInput>): Promise<CountSession> {
  requireRole(ctx, "admin");
  const before = await getSession(ctx, id);
  const r = await ctx.sql.query(
    "UPDATE count_sessions SET name = $2, due_date = $3::date, note = $4 WHERE id = $1 AND version = $5 AND deleted_at IS NULL",
    [id, input.name, input.dueDate, input.note, input.expectedVersion],
  );
  if (r.rowCount === 0) throw conflict("version_conflict", { current: before });
  await audit(
    ctx,
    "session.update",
    { type: "session", id, sessionId: id },
    {
      before: { name: before.name, due_date: before.dueDate, note: before.note },
      after: { name: input.name, due_date: input.dueDate, note: input.note },
    },
  );
  return getSession(ctx, id);
}

async function transition(
  ctx: Ctx,
  id: string,
  expectedVersion: number,
  from: string,
  to: string,
  action: string,
  details: Record<string, unknown> = {},
): Promise<CountSession> {
  requireRole(ctx, "admin");
  const before = await getSession(ctx, id);
  if (before.status !== from) {
    throw new AppError(409, "invalid_status", "invalid_status", { status: before.status });
  }
  const r = await ctx.sql.query(
    "UPDATE count_sessions SET status = $2 WHERE id = $1 AND version = $3 AND status = $4 AND deleted_at IS NULL",
    [id, to, expectedVersion, from],
  );
  if (r.rowCount === 0) throw conflict("version_conflict", { current: before });
  await audit(ctx, action, { type: "session", id, sessionId: id }, { from, to, ...details });
  return getSession(ctx, id);
}

export async function closeSession(
  ctx: Ctx,
  id: string,
  input: { expectedVersion: number; acknowledgePending: boolean },
): Promise<CountSession> {
  requireRole(ctx, "admin");
  // Lock the session row before counting (same order as createExport): line writes hold FOR SHARE on it until they
  // commit, so the pending count below cannot miss a line that is being added concurrently.
  await ctx.sql.query("SELECT 1 FROM count_sessions WHERE id = $1 FOR UPDATE", [id]);
  const stats = await getStats(ctx, id);
  if (stats.pending > 0 && !input.acknowledgePending) {
    throw new AppError(409, "pending_not_acknowledged", "pending_not_acknowledged", { pending: stats.pending });
  }
  return transition(ctx, id, input.expectedVersion, "active", "closed", "session.close", {
    pending_at_close: stats.pending,
    lines_at_close: stats.total,
    unreviewed_duplicates: stats.unreviewedDuplicateGroups,
  });
}

export async function reopenSession(ctx: Ctx, id: string, expectedVersion: number): Promise<CountSession> {
  return transition(ctx, id, expectedVersion, "closed", "active", "session.reopen");
}

export async function deleteSession(
  ctx: Ctx,
  id: string,
  input: { confirmName: string; reason: string; expectedVersion: number },
): Promise<void> {
  requireRole(ctx, "admin");
  const before = await getSession(ctx, id);
  if (input.confirmName.trim() !== before.name) throw new AppError(422, "confirm_name_mismatch");
  const r = await ctx.sql.query(
    "UPDATE count_sessions SET deleted_at = now(), deleted_by = ih_current_user_id(), delete_reason = $3 WHERE id = $1 AND version = $2 AND deleted_at IS NULL",
    [id, input.expectedVersion, input.reason],
  );
  if (r.rowCount === 0) throw conflict("version_conflict", { current: before });
  const stats = await ctx.sql.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM count_lines WHERE session_id = $1 AND deleted_at IS NULL",
    [id],
  );
  await audit(
    ctx,
    "session.delete",
    { type: "session", id, sessionId: id },
    {
      name: before.name,
      status: before.status,
      reason: input.reason,
      line_count: stats.rows[0]?.n ?? 0,
    },
  );
}

export async function restoreSession(ctx: Ctx, id: string): Promise<CountSession> {
  requireRole(ctx, "admin");
  const before = await getSession(ctx, id, { allowDeleted: true });
  if (!before.deletedAt) throw new AppError(409, "not_deleted");
  await ctx.sql.query("UPDATE count_sessions SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 AND deleted_at IS NOT NULL", [id]);
  await audit(ctx, "session.restore", { type: "session", id, sessionId: id }, { deleted_at: before.deletedAt });
  return getSession(ctx, id);
}

export async function purgeExpired(ctx: Ctx, dryRun: boolean) {
  requireRole(ctx, "admin");
  const r = await ctx.sql.query<{ session_id: string; session_name: string; deleted_at: unknown }>(
    "SELECT session_id, session_name, deleted_at FROM purge_expired_sessions($1)",
    [dryRun],
  );
  return r.rows.map((row) => ({ id: row.session_id, name: row.session_name, deletedAt: iso(row.deleted_at) }));
}

export async function getRevision(ctx: Ctx, id: string): Promise<string> {
  requireUser(ctx);
  const r = await ctx.sql.query<{ revision: string }>("SELECT revision::text AS revision FROM session_revisions WHERE session_id = $1", [
    id,
  ]);
  const rev = r.rows[0]?.revision;
  if (rev === undefined) throw notFound("session_not_found");
  return rev;
}

export async function getStats(ctx: Ctx, id: string): Promise<SessionStats> {
  requireUser(ctx);
  const totals = await ctx.sql.query<{ total: number; counted: number; planned_total: number; planned_counted: number }>(
    `SELECT count(*)::int AS total,
            count(quantity)::int AS counted,
            (count(*) FILTER (WHERE origin <> 'manual'))::int AS planned_total,
            (count(quantity) FILTER (WHERE origin <> 'manual'))::int AS planned_counted
       FROM count_lines WHERE session_id = $1 AND deleted_at IS NULL`,
    [id],
  );
  const groups = async (column: "category" | "location"): Promise<GroupProgress[]> => {
    const r = await ctx.sql.query<{ key: string; total: number; counted: number }>(
      `SELECT coalesce(${column}, '') AS key, count(*)::int AS total, count(quantity)::int AS counted
         FROM count_lines WHERE session_id = $1 AND deleted_at IS NULL GROUP BY 1`,
      [id],
    );
    return r.rows.sort((a, b) => a.key.localeCompare(b.key));
  };
  const dupLines = await duplicateLines(ctx, id);
  const reviews = await loadReviews(ctx, id);
  const dupGroups = await groupDuplicates(dupLines, reviews);
  const t = totals.rows[0] ?? { total: 0, counted: 0, planned_total: 0, planned_counted: 0 };
  return {
    total: t.total,
    counted: t.counted,
    pending: t.total - t.counted,
    plannedTotal: t.planned_total,
    plannedCounted: t.planned_counted,
    progressPercent: progressPercent(t.planned_counted, t.planned_total),
    duplicateGroups: dupGroups.length,
    unreviewedDuplicateGroups: dupGroups.filter((g) => !g.reviewed).length,
    byCategory: await groups("category"),
    byLocation: await groups("location"),
  };
}

/** Live lines whose normalised SKU occurs more than once in the session. */
export async function duplicateLines(ctx: Ctx, sessionId: string): Promise<CountLine[]> {
  const r = await ctx.sql.query<LineRow>(
    `SELECT ${LINE_COLUMNS} FROM ${LINE_FROM}
      WHERE l.session_id = $1 AND l.deleted_at IS NULL
        AND l.sku_key IN (
          SELECT d.sku_key FROM count_lines d
           WHERE d.session_id = $1 AND d.deleted_at IS NULL
           GROUP BY d.sku_key HAVING count(*) > 1)
      ORDER BY l.sku_key, l.location NULLS FIRST, l.id`,
    [sessionId],
  );
  return r.rows.map(toLine);
}
