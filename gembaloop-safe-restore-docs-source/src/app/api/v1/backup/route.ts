import type { NextRequest } from 'next/server';
import { exportBackup, restoreBackup } from '@/core/backup';
import { SYSTEM } from '@/core/db';
import { AppError, forbidden, invalid } from '@/core/errors';
import { enforceRate } from '@/server/auth';
import { handle, json, readJson, requireSession } from '@/server/http';
import type { ServerRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_RESTORE_BYTES = 450 * 1024 * 1024;

async function auditSystem(rt: ServerRuntime, actorId: string, action: string, detail: Record<string, unknown>, requestId: string): Promise<void> {
  await rt.db.tx(SYSTEM, async (q) => {
    await q.query(`insert into gl.audit_log (actor_id, actor_role, action, target_type, detail, request_id) values ($1, 'admin', $2, 'backup', $3::text::jsonb, $4)`, [actorId, action, JSON.stringify(detail), requestId]);
  });
}

/** POST { action: "export" } → backup JSON; { action: "restore", dryRun, confirm, data } → restore report. Admin only. */
export const POST = handle(async (requestId, req: NextRequest) => {
  const { rt, actor } = await requireSession(req, { csrf: true, requestId });
  if (actor.role !== 'admin') throw forbidden('Only an administrator can back up or restore');
  await enforceRate(rt.db, `backup:${actor.id}`, 20, 600);
  const body = (await readJson(req, MAX_RESTORE_BYTES)) as { action?: unknown; dryRun?: unknown; confirm?: unknown; data?: unknown };
  if (body.action === 'export') {
    const file = await exportBackup(rt.db, rt.env);
    await auditSystem(rt, actor.id, 'backup.export', { files: file.files.length }, requestId);
    return json({ data: file }, { requestId });
  }
  if (body.action === 'restore') {
    const dryRun = body.dryRun !== false;
    if (!dryRun && body.confirm !== 'RESTORE') throw invalid('Type RESTORE to confirm replacing all data');
    const report = await restoreBackup(rt.db, rt.env, body.data, { dryRun });
    // After a real restore the audit table is the restored one; record the event there.
    await auditSystem(rt, actor.id, dryRun ? 'backup.restore_dry_run' : 'backup.restore', { counts: report.counts, files: report.files }, requestId).catch(() => undefined);
    return json({ data: report }, { requestId });
  }
  throw new AppError('VALIDATION', 'Unknown backup action');
});
