import { randomBytes } from 'node:crypto';
import pg from 'pg';
import type { Db } from '@/core/db';
import { migrate } from '@/core/schema/migrate';
import { createPgDb } from '@/server/pg-db';

/** Creates a throw-away database on a real PostgreSQL (isolated per test file) and drops it on close. */
export async function createIsolatedPgDb(adminUrl: string): Promise<Db> {
  const name = `gl_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const db = createPgDb({ appUrl: url.toString(), max: 4 });
  await db.owner((q) => migrate(q));
  return {
    tx: db.tx,
    owner: db.owner,
    async close() {
      await db.close();
      const c = new pg.Client({ connectionString: adminUrl });
      await c.connect();
      await c.query(`drop database if exists ${name} with (force)`);
      await c.end();
    },
  };
}
