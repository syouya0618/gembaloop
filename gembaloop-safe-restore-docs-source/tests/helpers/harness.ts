import { PGlite } from '@electric-sql/pglite';
import { FIXTURE_ORIGIN, fixtureFetcher, pgBlobStore, sniffOnlyImages } from '@/core/adapters';
import { createSecretBox } from '@/core/crypto';
import type { Db } from '@/core/db';
import type { Env, RemoteFetcher } from '@/core/ops/kit';
import type { Runtime } from '@/core/ops';
import { createPgliteDb, PGLITE_PARSERS } from '@/core/pglite-db';
import { seedDemo, type SeedResult } from '@/core/seed';

export interface Harness extends Runtime {
  seed: SeedResult;
  /** Swap the remote peer (timeouts, 401, malformed responses, …). */
  setFetcher(f: RemoteFetcher): void;
  close(): Promise<void>;
}

/**
 * Database for a test file. Uses a real PostgreSQL when GL_TEST_DATABASE_URL is set
 * (`pnpm test:postgres:local`), otherwise an in-process PGlite. Both run the same migrations,
 * the same restricted `gl_app` role and the same RLS policies.
 */
export async function createTestDb(): Promise<Db> {
  const url = process.env.GL_TEST_DATABASE_URL;
  if (url) {
    const { createIsolatedPgDb } = await import('./pg-test-db');
    return createIsolatedPgDb(url);
  }
  const pg = await PGlite.create({ parsers: PGLITE_PARSERS });
  return createPgliteDb(pg);
}

/**
 * Empty, migrated database to restore a backup into. With GL_TEST_DATABASE_URL_RESTORE set
 * (`pnpm test:postgres:local` starts a second cluster for it) this is a database in ANOTHER PostgreSQL cluster,
 * so roles, grants and policies have to come from the migrations there, not from the source cluster.
 */
export async function createRestoreTargetDb(): Promise<Db> {
  const url = process.env.GL_TEST_DATABASE_URL_RESTORE;
  if (url) {
    if (!process.env.GL_TEST_DATABASE_URL) throw new Error('GL_TEST_DATABASE_URL_RESTORE needs GL_TEST_DATABASE_URL');
    const { createIsolatedPgDb } = await import('./pg-test-db');
    return createIsolatedPgDb(url);
  }
  return createTestDb();
}

export function testEnv(fetcherRef: { current: RemoteFetcher }): Env {
  return {
    mode: 'server',
    blobs: pgBlobStore,
    images: sniffOnlyImages,
    fetcher: { getJson: (o, p, t) => fetcherRef.current.getJson(o, p, t) },
    secrets: createSecretBox('test-only-secret-key-material-0123456789abcdef'),
    allowedOrigins: [FIXTURE_ORIGIN, 'https://other.example.test'],
    publicOrigin: 'https://gemba.example.test',
  };
}

export async function createHarness(opts: { withIntegration?: boolean; now?: Date } = {}): Promise<Harness> {
  const db = await createTestDb();
  const fetcherRef = { current: fixtureFetcher };
  const env = testEnv(fetcherRef);
  const seed = await seedDemo({ db, env }, { withIntegration: opts.withIntegration ?? false, now: opts.now });
  return { db, env, seed, setFetcher: (f) => (fetcherRef.current = f), close: () => db.close() };
}
