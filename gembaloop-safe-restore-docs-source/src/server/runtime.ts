import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { FIXTURE_ORIGIN, fixtureFetcher, pgBlobStore } from '@/core/adapters';
import { createSecretBox, randomCode, sha256Hex, uuid } from '@/core/crypto';
import { SYSTEM, type Db } from '@/core/db';
import { todayIn } from '@/core/domain/dates';
import type { Runtime } from '@/core/ops';
import { loadOrg, type Env } from '@/core/ops/kit';
import { reconcileAll } from '@/core/ops/schedule';
import { migrate } from '@/core/schema/migrate';
import { createSafeFetcher, fsBlobStore, sharpImages } from './adapters';
import { getConfig, type Config } from './config';

export interface ServerRuntime extends Runtime {
  config: Config;
  /** Day (org time zone) of the last successful reconciliation in this process. */
  reconciledDay: string | null;
}

const KEY = Symbol.for('gemba-loop.runtime');
type Holder = { [KEY]?: Promise<ServerRuntime> };

/** Structured one-line JSON log. Callers pass only non-secret fields. */
function log(level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ level, msg, ...extra, at: new Date().toISOString() });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

async function createDb(config: Config): Promise<Db> {
  if (config.db === 'pglite') {
    // Embedded single-process database: for development, automated tests and quick evaluation only.
    const { PGlite } = await import('@electric-sql/pglite');
    const { createPgliteDb, PGLITE_PARSERS } = await import('@/core/pglite-db');
    const dir = process.env.GL_PGLITE_MEMORY === '1' ? undefined : join(resolve(config.GL_DATA_DIR), 'pglite');
    if (dir) await mkdir(dir, { recursive: true });
    const pg = await PGlite.create({ dataDir: dir, parsers: PGLITE_PARSERS });
    log('warn', 'Using the embedded PGlite database (not for production; use PostgreSQL)');
    return createPgliteDb(pg);
  }
  const { createPgDb } = await import('./pg-db');
  const db = createPgDb({ appUrl: config.DATABASE_URL as string, ownerUrl: config.MIGRATION_DATABASE_URL });
  // Fail closed: the SECURITY DEFINER helpers (zone scoping, ticket numbers, notifications, link revocation) are owned
  // by the migration role and must see every row. With an owner that is subject to row-level security they would
  // silently compute wrong answers, so such a setup is refused at start-up instead of merely documented.
  const owner = (await db.owner((q) => q.query<{ ok: boolean; name: string }>(`select (rolsuper or rolbypassrls) as ok, rolname as name from pg_roles where rolname = current_user`)))[0];
  if (!owner?.ok) throw new Error(`The migration role "${owner?.name ?? '?'}" must be a superuser or have BYPASSRLS (ALTER ROLE … BYPASSRLS). See docs/architecture/database.md.`);
  if (config.GL_MIGRATE_ON_START === '1') {
    const ran = await db.owner((q) => migrate(q));
    if (ran.length > 0) log('info', 'migrations applied', { ran });
  }
  return db;
}

/** First boot: issue a one-time setup code (hash stored, plain text only in the server log). */
async function ensureSetupCode(db: Db, config: Config): Promise<void> {
  await db.tx(SYSTEM, async (q) => {
    const org = await loadOrg(q);
    if (org.setupCompletedAt) return;
    const code = config.GL_SETUP_CODE ?? `${randomCode(4)}-${randomCode(4)}-${randomCode(4)}`;
    await q.query(`delete from gl.auth_tokens where kind = 'setup'`);
    await q.query(`insert into gl.auth_tokens (id, kind, token_hash, expires_at) values ($1, 'setup', $2, now() + interval '30 days')`, [uuid(), await sha256Hex(`setup:${code}`)]);
    if (!config.GL_SETUP_CODE) {
      console.log(`\n[gemba-loop] First-run setup code: ${code}\n[gemba-loop] Open ${config.publicOrigin}/setup and create the first administrator.\n`);
    }
  });
}

async function boot(): Promise<ServerRuntime> {
  const config = getConfig();
  const db = await createDb(config);
  const sample = config.GL_SEED_SAMPLE;
  const allowedOrigins = [...config.GL_INTEGRATION_ORIGINS.map((o) => new URL(o).origin), ...(sample ? [FIXTURE_ORIGIN] : [])];
  const real = createSafeFetcher({ allowedOrigins, privateHosts: config.GL_INTEGRATION_PRIVATE_HOSTS, allowLoopbackHttp: config.GL_ALLOW_LOOPBACK_HTTP });
  const env: Env = {
    mode: 'server',
    blobs: config.GL_BLOB_STORE === 'db' ? pgBlobStore : fsBlobStore(join(resolve(config.GL_DATA_DIR), 'blobs')),
    images: sharpImages,
    // The sample-data profile answers its mock peer from the contract fixtures; every other origin uses the real, guarded fetcher.
    fetcher: { getJson: (origin, path, token) => (sample && origin === FIXTURE_ORIGIN ? fixtureFetcher.getJson(origin, path, token) : real.getJson(origin, path, token)) },
    secrets: createSecretBox(config.secretKey),
    allowedOrigins,
    publicOrigin: config.publicOrigin,
  };
  const rt: ServerRuntime = { db, env, config, reconciledDay: null };
  if (sample) {
    const empty = await db.tx(SYSTEM, async (q) => (await q.query(`select 1 from gl.users limit 1`)).length === 0);
    if (empty) {
      const { seedDemo } = await import('@/core/seed');
      const { setPasswordFor } = await import('./auth');
      const seeded = await seedDemo(rt, { withIntegration: true });
      // Sample logins exist only in this profile; the password is public by design.
      for (const actor of Object.values(seeded.actors)) await setPasswordFor(db, actor.id, 'demo-password-1234');
      log('warn', 'Sample data loaded (GL_SEED_SAMPLE=1). Do not use this profile for real data.');
    }
  }
  await ensureSetupCode(db, config);
  await reconcile(rt).catch((e) => log('error', 'reconcile failed', { error: e instanceof Error ? e.message : 'unknown' }));
  // Self-hosted scheduling: an in-process timer, idempotent, no external cron required.
  const timer = setInterval(() => void reconcile(rt).catch((e) => log('error', 'reconcile failed', { error: e instanceof Error ? e.message : 'unknown' })), 10 * 60_000);
  timer.unref();
  return rt;
}

/** Idempotent: materialises schedules and raises the day's notifications. Runs at start-up and every 10 minutes (see boot). */
export async function reconcile(rt: ServerRuntime): Promise<void> {
  await rt.db.tx(SYSTEM, async (q) => {
    const org = await loadOrg(q);
    const today = todayIn(org.timezone);
    await reconcileAll(q, org, today);
    await q.query(`delete from gl.sessions where expires_at < now()`);
    await q.query(`delete from gl.auth_tokens where expires_at < now() - interval '7 days'`);
    await q.query(`delete from gl.rate_limits where reset_at < now()`);
    rt.reconciledDay = today;
  });
}

/** Process-wide singleton (survives dev hot reload). A failed boot is retried on the next request. */
export function getRuntime(): Promise<ServerRuntime> {
  const g = globalThis as Holder;
  if (!g[KEY]) {
    g[KEY] = boot().catch((e) => {
      delete g[KEY];
      throw e;
    });
  }
  return g[KEY];
}

export { log };
