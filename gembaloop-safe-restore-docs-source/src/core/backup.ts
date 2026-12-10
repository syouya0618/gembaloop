import { z } from 'zod';
import type { Db } from './db';
import { AppError, badState, invalid } from './errors';
import type { Env } from './ops/kit';
import { SCHEMA_VERSION } from './schema/migrate';

export const BACKUP_FORMAT = 'gemba-loop-backup';
const MAX_FILE_BYTES = 300 * 1024 * 1024;

/** Insert order respects foreign keys. Volatile tables (sessions, one-time tokens, caches, rate limits) are never backed up. */
export const BACKUP_TABLES = [
  'org',
  'users',
  'credentials',
  'teams',
  'team_members',
  'floor_maps',
  'zones',
  'zone_teams',
  'templates',
  'template_versions',
  'task_defs',
  'calendar_days',
  'inspections',
  'occurrences',
  'occurrence_assignees',
  'occurrence_events',
  'inspection_answers',
  'inspection_revisions',
  'improvements',
  'improvement_events',
  'attachments',
  'reviews',
  'notifications',
  'audit_log',
  'kiosk_devices',
  'connections',
  'zone_links',
  'improvement_refs',
] as const;

const VOLATILE = ['sessions', 'auth_tokens', 'api_tokens', 'remote_cache', 'rate_limits', 'blobs'] as const;

const backupSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  formatVersion: z.literal(1),
  schemaVersion: z.number().int().min(1),
  exportedAt: z.string(),
  instanceId: z.uuid(),
  tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  files: z.array(z.strictObject({ key: z.string().min(1).max(300), b64: z.string() })),
});
export type BackupFile = z.infer<typeof backupSchema>;

export interface RestoreReport {
  ok: boolean;
  dryRun: boolean;
  counts: Record<string, number>;
  files: number;
  missingFiles: string[];
  instanceId: string;
  exportedAt: string;
}

const toB64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

// Preserve endpoint/mapping settings, never credentials or the authority granted by a past connection.
function disconnectedConnection(row: Record<string, unknown>): Record<string, unknown> {
  const settings = { ...row };
  delete settings.connection_epoch;
  return { ...settings, token_enc: null, status: 'disconnected', last_ok_at: null, last_checked_at: null, last_error: null };
}

/**
 * Logical backup of the whole installation (database rows + photo files) as one JSON document.
 * Contains password hashes and private business data: treat the file as a secret. Link keys are never exported.
 * For large sites prefer `pg_dump` + a copy of the upload volume (see docs/operations/backup-restore.md).
 */
export async function exportBackup(db: Db, env: Env): Promise<BackupFile> {
  return db.owner(async (q) => {
    const tables: Record<string, Record<string, unknown>[]> = {};
    for (const t of BACKUP_TABLES) {
      const row = (await q.query<{ rows: Record<string, unknown>[] }>(`select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as rows from gl.${t} t`))[0];
      const rows = row?.rows ?? [];
      tables[t] = t === 'connections' ? rows.map(disconnectedConnection) : rows;
    }
    const files: BackupFile['files'] = [];
    let total = 0;
    for (const a of tables.attachments ?? []) {
      const key = String(a.storage_key);
      const bytes = await env.blobs.get(q, key);
      if (!bytes) continue;
      total += bytes.byteLength;
      if (total > MAX_FILE_BYTES) throw badState('Photo files exceed 300 MB. Use pg_dump plus a copy of the upload volume instead (see the backup guide).');
      files.push({ key, b64: toB64(bytes) });
    }
    const org = tables.org?.[0];
    return { format: BACKUP_FORMAT, formatVersion: 1 as const, schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), instanceId: String(org?.instance_id), tables, files };
  });
}

class DryRunRollback extends Error {
  constructor(readonly report: RestoreReport) {
    super('dry run');
  }
}

/**
 * Replaces ALL data with the backup. `dryRun` performs the complete restore inside a transaction and
 * rolls it back, so the report reflects exactly what a real restore would do — without changing anything.
 * The instance id is restored as-is (same installation). After cloning to a second installation,
 * regenerate it (Settings → Organisation) so integrations do not confuse the two.
 */
export async function restoreBackup(db: Db, env: Env, raw: unknown, opts: { dryRun: boolean }): Promise<RestoreReport> {
  const parsed = backupSchema.safeParse(raw);
  if (!parsed.success) throw invalid('This is not a valid GembaLoop backup file', { issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) });
  const file = parsed.data;
  // Versions 1 and 2 predate the internal row epoch. Provider keys and epochs are never restored.
  if (![1, 2, SCHEMA_VERSION].includes(file.schemaVersion)) throw invalid(`Backup schema version ${file.schemaVersion} does not match this installation (${SCHEMA_VERSION}). Restore into the same GembaLoop version, then upgrade.`);
  const unknown = Object.keys(file.tables).filter((t) => t !== 'api_tokens' && !(BACKUP_TABLES as readonly string[]).includes(t));
  if (unknown.length > 0) throw invalid(`Backup contains unknown tables: ${unknown.join(', ')}`);

  const run = async (): Promise<RestoreReport> =>
    db.owner(async (q) => {
      const all = [...BACKUP_TABLES, ...VOLATILE].map((t) => `gl.${t}`).join(', ');
      await q.query(`truncate table ${all} restart identity cascade`);
      const counts: Record<string, number> = {};
      for (const t of BACKUP_TABLES) {
        const original = file.tables[t] ?? [];
        const rows = t === 'connections' ? original.map(disconnectedConnection) : original;
        counts[t] = rows.length;
        if (rows.length === 0) continue;
        const overriding = t === 'audit_log' ? 'overriding system value' : '';
        await q.query(`insert into gl.${t} ${overriding} select * from jsonb_populate_recordset(null::gl.${t}, $1::text::jsonb)`, [JSON.stringify(rows)]);
      }
      if ((counts.org ?? 0) !== 1) throw invalid('Backup must contain exactly one organisation row');
      const admins = Number((await q.query<{ n: number }>(`select count(*)::int as n from gl.users where role = 'admin' and status = 'active'`))[0]?.n ?? 0);
      if (admins === 0) throw invalid('Backup has no active admin; restoring it would lock everyone out');
      await q.query(`select setval(pg_get_serial_sequence('gl.audit_log', 'id'), coalesce((select max(id) from gl.audit_log), 0) + 1, false)`);
      const have = new Set(file.files.map((f) => f.key));
      const missingFiles = (file.tables.attachments ?? []).map((a) => String(a.storage_key)).filter((k) => !have.has(k));
      const report: RestoreReport = { ok: true, dryRun: opts.dryRun, counts, files: file.files.length, missingFiles, instanceId: file.instanceId, exportedAt: file.exportedAt };
      if (opts.dryRun) throw new DryRunRollback(report);
      for (const f of file.files) await env.blobs.put(q, f.key, fromB64(f.b64));
      return report;
    });

  try {
    return await run();
  } catch (e) {
    if (e instanceof DryRunRollback) return e.report;
    if (e instanceof AppError) throw e;
    const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
    throw invalid('The backup could not be restored; nothing was changed', { sqlState: typeof code === 'string' ? code : null });
  }
}
