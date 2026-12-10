import { describe, expect, it } from 'vitest';
import { exportBackup, restoreBackup } from '@/core/backup';
import { SYSTEM } from '@/core/db';
import { randomToken, sha256Hex } from '@/core/crypto';
import { migrate } from '@/core/schema/migrate';
import { runOp } from '@/core/ops';
import { verifyApiToken } from '@/core/ops/integration';
import { createHarness } from '../helpers/harness';

const otherPeer = '22222222-2222-4222-8222-222222222222';

describe('provider credential lifecycle', () => {
  it('migration revokes legacy provider credentials without assigning them to a peer', async () => {
    const h = await createHarness({ withIntegration: true });
    try {
      const legacy = randomToken('glp_');
      const hash = await sha256Hex(legacy);
      await h.db.owner(async (q) => {
        await q.exec('alter table gl.api_tokens drop constraint api_token_bound_or_revoked; alter table gl.api_tokens drop column inventory_instance_id;');
        await q.query("delete from public.gl_migrations where id = '002_peer_bound_tokens'");
        await q.query("insert into gl.api_tokens (name, token_hash) values ('Synthetic migration key', $1)", [hash]);
        expect(await migrate(q)).toEqual(['002_peer_bound_tokens']);
        expect((await q.query('select (revoked_at is not null) as revoked, inventory_instance_id from gl.api_tokens'))[0])
          .toEqual({ revoked: true, inventory_instance_id: null });
      });
      expect(await h.db.tx(SYSTEM, (q) => verifyApiToken(q, legacy, new Date()))).toBeNull();
    } finally { await h.close(); }
  });

  it('binds a new credential only to the confirmed peer', async () => {
    const h = await createHarness({ withIntegration: true });
    try {
      const admin = h.seed.actors.admin;
      const peer = (await runOp(h, admin, 'integration.status', {})).remoteInstanceId!;
      expect(peer).toMatch(/^[0-9a-f-]{36}$/);
      await expect(runOp(h, admin, 'apiTokens.create', { name: 'Synthetic other peer', inventoryInstanceId: otherPeer })).rejects.toThrow();
      const key = await runOp(h, admin, 'apiTokens.create', { name: 'Synthetic provider', inventoryInstanceId: peer });
      const result = await h.db.tx(SYSTEM, (q) => verifyApiToken(q, key.token, new Date()));
      expect(result).toEqual({ tokenId: key.id, inventoryInstanceId: peer, scopes: ['improvement:read'] });
      await runOp(h, admin, 'integration.disconnect', {});
      expect(await h.db.tx(SYSTEM, (q) => verifyApiToken(q, key.token, new Date()))).toBeNull();
    } finally { await h.close(); }
  });

  it('does not export link credentials or bring them back during a legacy restore', async () => {
    const h = await createHarness({ withIntegration: true });
    try {
      const admin = h.seed.actors.admin;
      const peer = (await runOp(h, admin, 'integration.status', {})).remoteInstanceId!;
      const old = await runOp(h, admin, 'apiTokens.create', { name: 'Synthetic old key', inventoryInstanceId: peer });
      const exported = await exportBackup(h.db, h.env);
      expect(exported.tables.api_tokens).toBeUndefined();
      expect(exported.tables.connections?.[0]).toMatchObject({ token_enc: null, status: 'disconnected' });
      const historical = await h.db.owner(async (q) => ({
        api_tokens: await q.query('select * from gl.api_tokens'),
        connections: await q.query('select * from gl.connections'),
      }));
      await runOp(h, admin, 'apiTokens.revoke', { id: old.id });
      const active = await runOp(h, admin, 'apiTokens.create', { name: 'Synthetic current key', inventoryInstanceId: peer });
      const verify = (token: string) => h.db.tx(SYSTEM, (q) => verifyApiToken(q, token, new Date()));
      const legacy = { ...exported, schemaVersion: 1, tables: { ...exported.tables, ...historical } };
      await restoreBackup(h.db, h.env, legacy, { dryRun: true });
      expect(await verify(active.token)).not.toBeNull();
      await restoreBackup(h.db, h.env, legacy, { dryRun: false });
      expect(await verify(old.token)).toBeNull();
      expect(await verify(active.token)).toBeNull();
      expect(await runOp(h, admin, 'integration.status', {})).toMatchObject({ status: 'disconnected' });
      expect((await h.db.owner((q) => q.query('select token_enc from gl.connections')))[0]).toEqual({ token_enc: null });
    } finally { await h.close(); }
  });
});
