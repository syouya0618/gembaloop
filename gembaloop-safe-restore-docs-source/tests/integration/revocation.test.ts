/**
 * Regression tests for OFL-REV-01 (2026-12-08): a revoked token noticed by the administrator's connection test left
 * the cached Inventory Hub data in the database, and a read that was still waiting for the peer while access was
 * revoked could store (or show) its copy afterwards.
 * contract/open-factory-link-v1.md: when access is revoked or the read scope is lost, the cached copy is hidden AND
 * deleted, whatever noticed it. Tests named "regression" fail on the code as it was before the fix; "control" tests
 * pin behaviour that was already right.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIXTURE_ORIGIN, fixtureFetcher, fixtures } from '@/core/adapters';
import { BASE_PATH } from '@/core/contract/open-factory-link';
import { SYSTEM, type Db, type Queryable } from '@/core/db';
import { runOp, type Runtime } from '@/core/ops';
import { CACHE_TTL_MS } from '@/core/ops/integration';
import type { RemoteFetcher, RemoteResponse } from '@/core/ops/kit';
import { createHarness, type Harness } from '../helpers/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness({ withIntegration: true });
});
afterEach(async () => h.close());

const refusal = (status: 401 | 403): RemoteResponse => ({ status, json: { error: { code: status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN', message: 'refused', requestId: 'r' } } });
/** A peer that answers some paths differently and everything else from the shared fixtures. */
const peer = (override: (path: string) => RemoteResponse | undefined | Promise<RemoteResponse | undefined>): RemoteFetcher => ({
  getJson: async (o, p, t) => (await override(p)) ?? fixtureFetcher.getJson(o, p, t),
});
/** Past the freshness window, so the next read asks the peer again. */
const expired = () => ({ now: new Date(Date.now() + CACHE_TTL_MS + 1000) });
const NOTHING = { data: null, fetchedAt: null, stale: false };

const cacheRows = async (): Promise<number> => (await h.db.tx(SYSTEM, (q) => q.query<{ n: number }>(`select count(*)::int as n from gl.remote_cache`)))[0]?.n ?? -1;
const connection = async () => (await h.db.tx(SYSTEM, (q) => q.query<{ status: string; last_error: string | null }>(`select status, last_error from gl.connections`)))[0];

/** The catalog, the count sessions and the lines of one session: three stored copies, as in the two-application check. */
async function fillCache(): Promise<void> {
  const { worker } = h.seed.actors;
  expect((await runOp(h, worker, 'inventory.catalog', {})).data).not.toBeNull();
  expect((await runOp(h, worker, 'inventory.snapshots', {})).data).not.toBeNull();
  expect((await runOp(h, worker, 'inventory.lines', { snapshotId: 'snapshot-001' })).data).not.toBeNull();
  expect(await cacheRows()).toBe(3);
}

/** No read shows any Inventory Hub data. */
async function expectNothingShown(): Promise<void> {
  const { worker } = h.seed.actors;
  expect((await runOp(h, worker, 'inventory.catalog', {})).data).toBeNull();
  expect((await runOp(h, worker, 'inventory.snapshots', {})).data).toBeNull();
  expect((await runOp(h, worker, 'inventory.lines', { snapshotId: 'snapshot-001' })).data).toBeNull();
  expect((await runOp(h, worker, 'inventory.zone', { zoneId: h.seed.zoneIds['A-01'] as string })).lines).toBeNull();
}

describe('a revocation found by a read or by the connection test', () => {
  for (const status of [401, 403] as const) {
    it(`control: a read that meets ${status} deletes the copy and shows nothing`, async () => {
      await fillCache();
      h.setFetcher(peer(() => refusal(status)));
      expect(await runOp(h, h.seed.actors.worker, 'inventory.catalog', {}, expired())).toEqual({ ...NOTHING, error: 'unauthorized' });
      expect(await connection()).toEqual({ status: 'revoked', last_error: `Remote answered ${status}` });
      expect(await cacheRows()).toBe(0);
      await expectNothingShown();
    });

    it(`regression: the connection test that meets ${status} deletes the copy and shows nothing`, async () => {
      await fillCache();
      h.setFetcher(peer(() => refusal(status)));
      expect(await runOp(h, h.seed.actors.admin, 'integration.test', {})).toEqual({ ok: false, reason: 'unauthorized', message: `Remote answered ${status}` });
      expect(await connection()).toEqual({ status: 'revoked', last_error: `Remote answered ${status}` });
      expect(await cacheRows()).toBe(0);
      await expectNothingShown();
    });
  }

  it('regression: the connection test that finds the read scope gone deletes the copy too (loss of rights)', async () => {
    await fillCache();
    h.setFetcher(peer((p) => (p.startsWith(`${BASE_PATH}/capabilities`) ? { status: 200, json: { data: { ...fixtures.inventory.capabilities.data, scopes: [] } } } : undefined)));
    expect(await runOp(h, h.seed.actors.admin, 'integration.test', {})).toMatchObject({ ok: false, reason: 'missing_scope' });
    expect(await connection()).toEqual({ status: 'failed', last_error: 'The token lacks the inventory:read scope' });
    expect(await cacheRows()).toBe(0);
    await expectNothingShown();
  });

  it("control: a viewer's read may revoke and delete as well (row-level security lets every member refresh the connection health and the cache)", async () => {
    await fillCache();
    h.setFetcher(peer(() => refusal(401)));
    expect(await runOp(h, h.seed.actors.viewer, 'inventory.catalog', {}, expired())).toEqual({ ...NOTHING, error: 'unauthorized' });
    expect(await connection()).toEqual({ status: 'revoked', last_error: 'Remote answered 401' });
    expect(await cacheRows()).toBe(0);
  });

  it('control: after a new token is entered and tested, reading works again', async () => {
    const { admin } = h.seed.actors;
    await fillCache();
    h.setFetcher(peer(() => refusal(401)));
    await runOp(h, admin, 'integration.test', {});
    h.setFetcher(fixtureFetcher);
    await runOp(h, admin, 'integration.save', { origin: FIXTURE_ORIGIN, token: 'a-replacement-token-0123456789' });
    expect(await runOp(h, admin, 'integration.test', {})).toMatchObject({ ok: true });
    await fillCache();
    expect(await connection()).toEqual({ status: 'connected', last_error: null });
  });
});

/**
 * A request that is still waiting for the peer when access is revoked. PGlite runs one transaction at a time, so the
 * concurrent change is replayed inside the reader's own transaction, at the point where a change committed by another
 * request becomes visible to the reader (READ COMMITTED: each statement sees what was committed before it started).
 * The block further down runs the same race as two real transactions on PostgreSQL.
 */
describe('a read that is in flight while access is revoked', () => {
  /** Runs operations through the harness database, but lets the test reach the transaction that is open right now. */
  function reachableTransaction(): { rt: Runtime; open: () => Queryable } {
    let current: Queryable | null = null;
    const db: Db = {
      ...h.db,
      tx: (ctx, fn) =>
        h.db.tx(ctx, (q) => {
          current = q;
          return fn(q).finally(() => {
            current = null;
          });
        }),
    };
    const open = (): Queryable => {
      if (!current) throw new Error('no transaction is open');
      return current;
    };
    return { rt: { db, env: h.env }, open };
  }

  /** What another request commits when the peer refuses its token. */
  const revokedElsewhere = async (q: Queryable): Promise<void> => {
    await q.query(`update gl.connections set status = 'revoked', last_checked_at = now(), last_error = 'Remote answered 401' where kind = 'inventory-hub'`);
    await q.query(`delete from gl.remote_cache where kind = 'inventory-hub'`);
  };

  it('regression: a fetch that succeeds after the revocation committed is neither stored nor shown', async () => {
    await fillCache();
    const tx = reachableTransaction();
    h.setFetcher(
      peer(async (p) => {
        // the request for the items left before the token was revoked, so the peer still answers it
        if (p.startsWith(`${BASE_PATH}/items`)) await revokedElsewhere(tx.open());
        return undefined;
      }),
    );
    expect(await runOp(tx.rt, h.seed.actors.worker, 'inventory.catalog', {}, expired())).toEqual({ ...NOTHING, error: 'not_connected' });
    expect(await cacheRows()).toBe(0);
    expect(await connection()).toEqual({ status: 'revoked', last_error: 'Remote answered 401' });
  });

  it('regression: a fetch that fails after the revocation committed neither shows the old copy nor overwrites the reason', async () => {
    await fillCache();
    const tx = reachableTransaction();
    h.setFetcher({
      getJson: async () => {
        await revokedElsewhere(tx.open());
        throw new Error('Timed out');
      },
    });
    expect(await runOp(tx.rt, h.seed.actors.worker, 'inventory.catalog', {}, expired())).toEqual({ ...NOTHING, error: 'not_connected' });
    expect(await cacheRows()).toBe(0);
    expect(await connection()).toEqual({ status: 'revoked', last_error: 'Remote answered 401' });
  });

  it('regression: a 401 for a token the administrator has just replaced does not mark the new token revoked', async () => {
    await fillCache();
    const tx = reachableTransaction();
    const replacement = await h.env.secrets.encrypt('a-replacement-token-0123456789');
    h.setFetcher(
      peer(async () => {
        // what integration.save commits while this request waits for the peer with the old token
        const q = tx.open();
        await q.query(`update gl.connections set token_enc = $1, status = 'untested', last_error = null, version = version + 1 where kind = 'inventory-hub'`, [replacement]);
        await q.query(`delete from gl.remote_cache where kind = 'inventory-hub'`);
        return refusal(401);
      }),
    );
    // an administrator's read, because only an administrator may change the token, in this replay as well
    expect(await runOp(tx.rt, h.seed.actors.admin, 'inventory.catalog', {}, expired())).toEqual({ ...NOTHING, error: 'unauthorized' });
    expect(await connection()).toEqual({ status: 'untested', last_error: null });
    expect(await cacheRows()).toBe(0);
  });
});

/** Two requests that really overlap. Needs PostgreSQL (`pnpm test:postgres:local`); PGlite runs one transaction at a time. */
describe.runIf(Boolean(process.env.GL_TEST_DATABASE_URL))('the same race as two real transactions (PostgreSQL)', () => {
  const signal = () => {
    let fire = (): void => undefined;
    const fired = new Promise<void>((resolve) => {
      fire = resolve;
    });
    return { fire: () => fire(), fired };
  };

  /** Waits (at most 5 s) until a session of this test database waits for a lock. */
  async function untilWaitingForALock(): Promise<void> {
    for (let i = 0; i < 100; i++) {
      const rows = await h.db.owner((q) => q.query<{ n: number }>(`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`));
      if ((rows[0]?.n ?? 0) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('the connection test never waited for the lock held by the read');
  }

  it('a revocation that commits while a read waits for the peer: the read stores and shows nothing', async () => {
    const { admin, worker } = h.seed.actors;
    await fillCache();
    const waiting = signal();
    const resume = signal();
    h.setFetcher(
      peer(async (p) => {
        if (p.startsWith(`${BASE_PATH}/capabilities`)) return refusal(401);
        if (p.startsWith(`${BASE_PATH}/locations`)) {
          waiting.fire();
          await resume.fired;
        }
        return undefined;
      }),
    );
    const reading = runOp(h, worker, 'inventory.catalog', {}, expired());
    await waiting.fired;
    expect(await runOp(h, admin, 'integration.test', {})).toMatchObject({ ok: false, reason: 'unauthorized' }); // commits while the read is open
    resume.fire();
    expect(await reading).toEqual({ ...NOTHING, error: 'not_connected' });
    expect(await cacheRows()).toBe(0);
    expect(await connection()).toEqual({ status: 'revoked', last_error: 'Remote answered 401' });
  });

  it('a revocation that has to wait for a read holding the connection row still leaves no copy behind', async () => {
    const { admin, worker } = h.seed.actors;
    // only the catalog is cached: the read below inserts new rows for the count sessions and the lines
    expect((await runOp(h, worker, 'inventory.catalog', {})).data).not.toBeNull();
    const waiting = signal();
    const resume = signal();
    h.setFetcher(
      peer(async (p) => {
        if (p.startsWith(`${BASE_PATH}/capabilities`)) return refusal(401);
        if (p.startsWith(`${BASE_PATH}/snapshots?`)) {
          waiting.fire();
          await resume.fired;
        }
        return undefined;
      }),
    );
    // inventory.zone stores the catalog first, which locks the connection row until it commits, then asks for the count sessions
    const reading = runOp(h, worker, 'inventory.zone', { zoneId: h.seed.zoneIds['A-01'] as string }, expired());
    await waiting.fired;
    const testing = runOp(h, admin, 'integration.test', {});
    await untilWaitingForALock();
    resume.fire();
    await reading; // committed before the revocation: what it showed was read before the token was revoked
    expect(await testing).toMatchObject({ ok: false, reason: 'unauthorized' });
    expect(await cacheRows()).toBe(0);
    expect(await connection()).toEqual({ status: 'revoked', last_error: 'Remote answered 401' });
  });
});
