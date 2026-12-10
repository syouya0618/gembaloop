import pg from 'pg';
import { applyContext, PG_OID, pgTimestampToIso, type Db, type DbContext, type OwnerQueryable, type Queryable } from '@/core/db';

// Same JS shapes as the PGlite adapter: dates stay strings, timestamps are ISO-8601 UTC.
pg.types.setTypeParser(PG_OID.DATE, (v) => v);
pg.types.setTypeParser(PG_OID.TIMESTAMPTZ, pgTimestampToIso);
pg.types.setTypeParser(PG_OID.TIMESTAMP, pgTimestampToIso);
pg.types.setTypeParser(PG_OID.NUMERIC, (v) => Number(v));
pg.types.setTypeParser(PG_OID.INT8, (v) => Number(v));

const wrap = (client: pg.PoolClient): OwnerQueryable => ({
  async query<T>(sql: string, params?: unknown[]) {
    return (await client.query(sql, params)).rows as T[];
  },
  async exec(sql: string) {
    await client.query(sql);
  },
});

export interface PgDbOptions {
  /** Connection used for every request. It is always dropped to the restricted `gl_app` role. */
  appUrl: string;
  /** Owner connection, used only for migrations and restore. Defaults to `appUrl`. */
  ownerUrl?: string;
  max?: number;
}

/**
 * node-postgres adapter. Even if the login role is powerful (single-URL setups), every app connection
 * runs `SET ROLE gl_app`, so row-level security is always enforced for request handling.
 */
export function createPgDb(opts: PgDbOptions): Db & { ready(): Promise<void> } {
  const base = { connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000 };
  const appPool = new pg.Pool({ ...base, connectionString: opts.appUrl, max: opts.max ?? 10, options: '-c timezone=UTC -c statement_timeout=15000 -c idle_in_transaction_session_timeout=30000' });
  const ownerPool = new pg.Pool({ ...base, connectionString: opts.ownerUrl ?? opts.appUrl, max: 2, options: '-c timezone=UTC' });
  // Never let an idle-client error crash the process.
  appPool.on('error', (e) => console.error(JSON.stringify({ level: 'error', msg: 'pg app pool error', code: (e as { code?: string }).code ?? null })));
  ownerPool.on('error', (e) => console.error(JSON.stringify({ level: 'error', msg: 'pg owner pool error', code: (e as { code?: string }).code ?? null })));

  async function run<T>(pool: pg.Pool, before: string | null, fn: (q: OwnerQueryable) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('begin');
      if (before) await client.query(before);
      const out = await fn(wrap(client));
      await client.query('commit');
      return out;
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  return {
    tx<T>(ctx: DbContext, fn: (q: Queryable) => Promise<T>): Promise<T> {
      return run(appPool, 'set local role gl_app', async (q) => {
        await applyContext(q, ctx);
        return fn(q);
      });
    },
    owner<T>(fn: (q: OwnerQueryable) => Promise<T>): Promise<T> {
      return run(ownerPool, null, fn);
    },
    async ready() {
      await run(ownerPool, null, async (q) => {
        await q.query('select 1');
      });
    },
    async close() {
      await Promise.all([appPool.end(), ownerPool.end()]);
    },
  };
}
