import { type DuplicateGroup, type DuplicateReview, groupDuplicates } from "../../domain/duplicates.ts";
import { conflict } from "../errors.ts";
import { audit, type Ctx, isoRequired, requireRole, requireUser } from "./common.ts";
import { duplicateLines } from "./sessions.ts";

export async function loadReviews(ctx: Ctx, sessionId: string): Promise<DuplicateReview[]> {
  const r = await ctx.sql.query<{
    sku_key: string;
    signature: string;
    reviewed_by_name: string | null;
    reviewed_at: unknown;
    note: string | null;
  }>(
    `SELECT d.sku_key, d.signature, u.display_name AS reviewed_by_name, d.reviewed_at, d.note
       FROM duplicate_reviews d LEFT JOIN user_directory u ON u.id = d.reviewed_by
      WHERE d.session_id = $1`,
    [sessionId],
  );
  return r.rows.map((row) => ({
    skuKey: row.sku_key,
    signature: row.signature,
    reviewedByName: row.reviewed_by_name,
    reviewedAt: isoRequired(row.reviewed_at),
    note: row.note,
  }));
}

export async function listDuplicates(ctx: Ctx, sessionId: string): Promise<DuplicateGroup[]> {
  requireUser(ctx);
  const lines = await duplicateLines(ctx, sessionId);
  return groupDuplicates(lines, await loadReviews(ctx, sessionId));
}

/**
 * Marks a duplicate group as "checked". The signature sent by the client must match the
 * current group; otherwise the group changed while the user was looking at it.
 */
export async function reviewDuplicate(
  ctx: Ctx,
  sessionId: string,
  input: { skuKey: string; signature: string; note: string | null },
): Promise<DuplicateGroup> {
  requireRole(ctx, "admin", "worker");
  const groups = await listDuplicates(ctx, sessionId);
  const group = groups.find((g) => g.skuKey === input.skuKey);
  if (!group || group.signature !== input.signature) {
    throw conflict("duplicate_changed", { current: group ?? null });
  }
  await ctx.sql.query(
    `INSERT INTO duplicate_reviews (session_id, sku_key, signature, note, reviewed_by)
     VALUES ($1, $2, $3, $4, ih_current_user_id())
     ON CONFLICT (session_id, sku_key) DO UPDATE SET signature = EXCLUDED.signature, note = EXCLUDED.note`,
    [sessionId, input.skuKey, input.signature, input.note],
  );
  await audit(
    ctx,
    "duplicate.review",
    { type: "sku", id: input.skuKey, sessionId },
    {
      line_ids: group.lines.map((l) => l.id),
      note: input.note,
    },
  );
  const after = await listDuplicates(ctx, sessionId);
  return after.find((g) => g.skuKey === input.skuKey) ?? group;
}
