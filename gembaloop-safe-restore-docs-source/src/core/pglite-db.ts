import type { PGlite, Transaction } from '@electric-sql/pglite';
import { applyContext, PG_OID, pgTimestampToIso, type Db, type DbContext, type OwnerQueryable, type Queryable } from './db';
import { migrate, type Migration } from './schema/migrate';

/** Pass to `PGlite.create()` so both drivers return the same JS shapes. */
export const PGLITE_PARSERS = {
  [PG_OID.DATE]: (v: string) => v,
  [PG_OID.TIMESTAMPTZ]: pgTimestampToIso,
  [PG_OID.TIMESTAMP]: pgTimestampToIso,
  [PG_OID.NUMERIC]: (v: string) => Number(v),
  [PG_OID.INT8]: (v: string) => Number(v),
};

const wrap = (tx: Transaction): OwnerQueryable => ({
  async query<T>(sql: string, params?: unknown[]) {
    return (await tx.query<T>(sql, params as unknown[])).rows;
  },
  async exec(sql: string) {
    await tx.exec(sql);
  },
});

/** Wraps a PGlite instance (Node tests or the browser demo): migrates as owner, then drops to `gl_app`. */
export async function createPgliteDb(pg: PGlite, migrations?: Migration[]): Promise<Db> {
  await pg.exec(`set time zone 'UTC'`);
  await pg.transaction(async (tx) => {
    await migrate(wrap(tx), migrations);
  });
  await pg.exec('set role gl_app');
  return {
    tx<T>(ctx: DbContext, fn: (q: Queryable) => Promise<T>): Promise<T> {
      return pg.transaction(async (tx) => {
        const q = wrap(tx);
        await applyContext(q, ctx);
        return fn(q);
      }) as Promise<T>;
    },
    owner<T>(fn: (q: OwnerQueryable) => Promise<T>): Promise<T> {
      // SET ROLE is transactional: a rollback restores gl_app automatically.
      return pg.transaction(async (tx) => {
        await tx.exec('reset role');
        const result = await fn(wrap(tx));
        await tx.exec('set role gl_app');
        return result;
      }) as Promise<T>;
    },
    close: () => pg.close(),
  };
}
