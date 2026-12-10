import { type Ctx, isoRequired, requireRole } from "./common.ts";

export interface AuditEntry {
  id: string;
  occurredAt: string;
  actorLabel: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  sessionId: string | null;
  details: Record<string, unknown>;
}

export async function listAudit(
  ctx: Ctx,
  query: { before?: string | null; action?: string | null; sessionId?: string | null; limit: number },
): Promise<{ items: AuditEntry[]; nextBefore: string | null }> {
  requireRole(ctx, "admin");
  const r = await ctx.sql.query<{
    id: string;
    occurred_at: unknown;
    actor_label: string | null;
    actor_role: string | null;
    action: string;
    target_type: string | null;
    target_id: string | null;
    session_id: string | null;
    details: Record<string, unknown>;
  }>(
    `SELECT id::text AS id, occurred_at, actor_label, actor_role, action, target_type, target_id, session_id, details
       FROM audit_events
      WHERE ($1::bigint IS NULL OR id < $1::bigint)
        AND ($2::text IS NULL OR action LIKE $2 || '%')
        AND ($3::uuid IS NULL OR session_id = $3::uuid)
      ORDER BY id DESC LIMIT $4`,
    [query.before ?? null, query.action ?? null, query.sessionId ?? null, query.limit + 1],
  );
  const rows = r.rows.slice(0, query.limit);
  return {
    items: rows.map((e) => ({
      id: e.id,
      occurredAt: isoRequired(e.occurred_at),
      actorLabel: e.actor_label,
      actorRole: e.actor_role,
      action: e.action,
      targetType: e.target_type,
      targetId: e.target_id,
      sessionId: e.session_id,
      details: e.details,
    })),
    nextBefore: r.rows.length > query.limit ? (rows.at(-1)?.id ?? null) : null,
  };
}

export async function verifyAudit(ctx: Ctx): Promise<{ checked: number; firstBrokenSeq: string | null }> {
  requireRole(ctx, "admin");
  const r = await ctx.sql.query<{ checked: number; first_broken_seq: string | null }>(
    "SELECT checked::int AS checked, first_broken_seq::text AS first_broken_seq FROM verify_audit_chain()",
  );
  const row = r.rows[0];
  return { checked: row?.checked ?? 0, firstBrokenSeq: row?.first_broken_seq ?? null };
}
