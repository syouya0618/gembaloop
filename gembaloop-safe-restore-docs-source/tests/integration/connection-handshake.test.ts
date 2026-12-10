import { describe, expect, it } from 'vitest';
import { FIXTURE_ORIGIN, fixtureFetcher, fixtures } from '@/core/adapters';
import { exportBackup, restoreBackup } from '@/core/backup';
import { SYSTEM } from '@/core/db';
import { runOp } from '@/core/ops';
import { verifyApiToken } from '@/core/ops/integration';
import type { RemoteResponse } from '@/core/ops/kit';
import { migrate } from '@/core/schema/migrate';
import { createHarness } from '../helpers/harness';

const otherOrigin = 'https://other.example.test';
const otherPeer = '22222222-2222-4222-8222-222222222222';
const caps = fixtures.inventory.capabilities.data;
const reply = (instanceId: string): RemoteResponse => ({ status: 200, json: { data: { ...caps, instanceId } } });

function gate() {
  let open = () => {};
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

describe('connection row identity and recovery', () => {
  it('upgrades schema 2 and rotates row identity on logical restore of schema 2', async () => {
    const h = await createHarness({ withIntegration: true });
    try {
      const epoch = async () => (await h.db.owner((q) => q.query<{ connection_epoch: string }>('select connection_epoch from gl.connections')))[0]?.connection_epoch;
      const original = await epoch();
      await h.db.owner(async (q) => {
        await q.exec('drop trigger connections_epoch_guard on gl.connections; drop function gl.connections_epoch_guard(); alter table gl.connections drop column connection_epoch');
        await q.query("delete from public.gl_migrations where id = '003_connection_epoch'");
        expect(await migrate(q)).toEqual(['003_connection_epoch']);
      });
      const upgraded = await epoch();
      expect(upgraded).toMatch(/^[0-9a-f-]{36}$/);
      expect(upgraded).not.toBe(original);
      const backup = await exportBackup(h.db, h.env);
      expect(backup.tables.connections?.[0]).not.toHaveProperty('connection_epoch');
      await restoreBackup(h.db, h.env, { ...backup, schemaVersion: 2 }, { dryRun: true });
      expect(await epoch()).toBe(upgraded);
      await restoreBackup(h.db, h.env, { ...backup, schemaVersion: 2 }, { dryRun: false });
      expect(await epoch()).not.toBe(upgraded);
      expect(await runOp(h, h.seed.actors.admin, 'integration.status', {})).toMatchObject({ status: 'disconnected' });
    } finally { await h.close(); }
  });

  it('cannot issue a key without an active configured token', async () => {
    const h = await createHarness({ withIntegration: true });
    try {
      await h.db.tx({ userId: h.seed.actors.admin.id, role: 'admin' }, (q) => q.query("update gl.connections set token_enc = '' where kind = 'inventory-hub'"));
      await expect(runOp(h, h.seed.actors.admin, 'apiTokens.create', { name: 'Synthetic no configured credential', inventoryInstanceId: caps.instanceId })).rejects.toThrow();
    } finally { await h.close(); }
  });
});

describe.runIf(Boolean(process.env.GL_TEST_DATABASE_URL))('overlapping administrator requests (real PostgreSQL)', () => {
  for (const action of ['switch-success', 'switch-refusal', 'switch-unreachable', 'disconnect', 'recreate'] as const) {
    it(`ignores a delayed handshake after ${action}`, async () => {
      const h = await createHarness({ withIntegration: true });
      const sent = gate();
      const replyAllowed = gate();
      let checking: Promise<unknown> | undefined;
      try {
        const { admin } = h.seed.actors;
        h.setFetcher({
          getJson: async (origin, path, token) => {
            if (origin === otherOrigin) return path.endsWith('/capabilities') ? reply(otherPeer) : fixtureFetcher.getJson(FIXTURE_ORIGIN, path, token);
            sent.open();
            await replyAllowed.promise;
            if (action === 'switch-refusal') return { status: 401, json: null };
            if (action === 'switch-unreachable') throw new Error('Synthetic timeout');
            return reply(caps.instanceId);
          },
        });
        const current = () => runOp(h, admin, 'integration.status', {});
        checking = runOp(h, admin, 'integration.test', {});
        await Promise.race([sent.promise, checking.then(() => { throw new Error('test did not pause at capabilities'); })]);
        if (action === 'disconnect') {
          await runOp(h, admin, 'integration.disconnect', {});
        } else if (action === 'recreate') {
          // Owner fixture: reconstruct identical values with a new row identity.
          await h.db.owner(async (q) => {
            const [row] = await q.query<{ settings: Record<string, unknown> }>('select to_jsonb(c) as settings from gl.connections c');
            const settings = row!.settings;
            await q.query('delete from gl.connections');
            await q.query('insert into gl.connections select * from jsonb_populate_record(null::gl.connections, $1::text::jsonb)', [JSON.stringify(settings)]);
            const [fresh] = await q.query<{ connection_epoch: string; version: number }>('select connection_epoch, version from gl.connections');
            expect(fresh?.connection_epoch).not.toBe(settings.connection_epoch);
            expect(fresh?.version).toBe(settings.version);
          });
        } else {
          await runOp(h, admin, 'integration.save', { origin: otherOrigin, token: 'synthetic-admin-rotation-2026' });
          expect(await runOp(h, admin, 'integration.test', {})).toMatchObject({ ok: true, instanceId: otherPeer });
        }
        const outcome = await current();
        const lineage = action.startsWith('switch') ? otherPeer : caps.instanceId;
        const key = outcome.status === 'connected' ? await runOp(h, admin, 'apiTokens.create', { name: 'Synthetic authorized key', inventoryInstanceId: lineage }) : null;
        if (key) {
          await h.db.owner((q) => q.query("insert into gl.remote_cache (kind, key, instance_id, payload) values ('inventory-hub', 'fixture-only', $1, '{}')", [lineage]));
        }
        replyAllowed.open();
        expect(await checking).toMatchObject({ ok: false, reason: 'connection_changed' });
        expect(await current()).toEqual(outcome);
        if (key) {
          expect(await h.db.tx(SYSTEM, (q) => verifyApiToken(q, key.token, new Date()))).not.toBeNull();
          expect(await h.db.owner((q) => q.query("select key from gl.remote_cache where key = 'fixture-only'"))).toEqual([{ key: 'fixture-only' }]);
        } else {
          await expect(runOp(h, admin, 'apiTokens.create', { name: 'Synthetic disconnected key', inventoryInstanceId: caps.instanceId })).rejects.toThrow();
        }
      } finally {
        replyAllowed.open();
        if (checking) await checking.catch(() => {});
        await h.close();
      }
    });
  }
});
