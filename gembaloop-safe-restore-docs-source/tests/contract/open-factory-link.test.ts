import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_ORIGIN, fixtureFetcher, fixtureResponse, fixtures } from '@/core/adapters';
import { BASE_PATH, capabilitiesSchema, errorSchema, issueSchema, issuesQuerySchema, itemSchema, lineSchema, list, locationSchema, single, snapshotSchema } from '@/core/contract/open-factory-link';
import { SYSTEM } from '@/core/db';
import { AppError } from '@/core/errors';
import { runOp } from '@/core/ops';
import { CACHE_TTL_MS, normalizeOrigin, providerCapabilities, providerIssues, STALE_LIMIT_MS, verifyApiToken } from '@/core/ops/integration';
import type { RemoteFetcher, RemoteResponse } from '@/core/ops/kit';
import { createHarness, type Harness } from '../helpers/harness';

const INV = fixtures.inventory.capabilities.data.instanceId;
let h: Harness;
beforeAll(async () => {
  h = await createHarness({ withIntegration: true });
});
afterAll(async () => h.close());

const fail = async (p: Promise<unknown>): Promise<AppError> => p.then(() => { throw new Error('expected a failure'); }, (e: unknown) => { if (e instanceof AppError) return e; throw e; });
const asIntegration = <T,>(fn: Parameters<Harness['db']['tx']>[1]) => h.db.tx({ userId: null, role: 'integration' }, fn) as Promise<T>;
/** A peer that answers one path differently and everything else from the fixtures. */
const peer = (override: (path: string) => RemoteResponse | Promise<RemoteResponse> | undefined): RemoteFetcher => ({ getJson: async (o, p, t) => (await override(p)) ?? fixtureFetcher.getJson(o, p, t) });
const later = (ms: number) => ({ now: new Date(Date.now() + ms) });

describe('shared fixtures are valid Open Factory Link v1 documents', () => {
  it('both repositories hold the same contract files (checksums recorded when received)', () => {
    const sums = readFileSync('contract/CHECKSUMS.sha256', 'utf8');
    expect(sums).toContain('fixtures.json');
    expect(sums).toContain('open-factory-link-v1.md');
  });
  it('every fixture parses with the executable schemas', () => {
    const f = fixtures;
    expect(single(capabilitiesSchema).parse(f.inventory.capabilities).data.product).toBe('inventory-hub');
    expect(single(capabilitiesSchema).parse(f.gemba.capabilities).data.scopes).toEqual(['improvement:read']);
    expect(list(locationSchema).parse(f.inventory.locations).total).toBe(1);
    expect(list(itemSchema).parse(f.inventory.items).data[0]?.locationId).toBe('loc-a01');
    expect(list(snapshotSchema).parse(f.inventory.snapshots).data[0]?.exportedAt).toBe('2026-12-02T03:00:00Z');
    expect(list(issueSchema).parse(f.gemba.issues).data[0]?.status).toBe('in_progress');
    // counted zero and "not counted" are different facts and must survive parsing
    expect(list(lineSchema).parse(f.inventory.lines).data.map((l) => l.quantity)).toEqual([0, null]);
    expect(list(lineSchema).parse(f.inventory.lines).data[1]).toMatchObject({ itemId: null, locationId: null });
  });
  it('ignores unknown extra fields but rejects missing / mistyped required ones', () => {
    const base = fixtures.inventory.items.data[0]!;
    expect(itemSchema.safeParse({ ...base, futureField: { anything: true } }).success).toBe(true);
    const { unit: _unit, ...missing } = base;
    expect(itemSchema.safeParse(missing).success).toBe(false);
    expect(itemSchema.safeParse({ ...base, active: 'yes' }).success).toBe(false);
    expect(lineSchema.safeParse({ ...fixtures.inventory.lines.data[0], quantity: -1 }).success).toBe(false);
    expect(lineSchema.safeParse({ ...fixtures.inventory.lines.data[0], quantity: 1.5 }).success).toBe(false);
    expect(snapshotSchema.safeParse({ ...fixtures.inventory.snapshots.data[0], exportedAt: '2026-12-02 12:00' }).success).toBe(false);
    expect(issueSchema.safeParse({ ...fixtures.gemba.issues.data[0], status: 'closed' }).success).toBe(false);
    expect(capabilitiesSchema.safeParse({ ...fixtures.gemba.capabilities.data, instanceId: 'not-a-uuid' }).success).toBe(false);
  });
  it('validates the /issues query (instance required, one of location / item required, page bounds)', () => {
    expect(issuesQuerySchema.safeParse({ inventoryInstanceId: INV, locationId: 'loc-a01' }).success).toBe(true);
    expect(issuesQuerySchema.parse({ inventoryInstanceId: INV, itemId: 'item-001' })).toMatchObject({ page: 1, pageSize: 50 });
    expect(issuesQuerySchema.safeParse({ inventoryInstanceId: INV }).success).toBe(false);
    expect(issuesQuerySchema.safeParse({ locationId: 'loc-a01' }).success).toBe(false);
    expect(issuesQuerySchema.safeParse({ inventoryInstanceId: INV, locationId: 'x', pageSize: '101' }).success).toBe(false);
    expect(issuesQuerySchema.safeParse({ inventoryInstanceId: INV, locationId: 'x', page: '0' }).success).toBe(false);
    expect(issuesQuerySchema.safeParse({ inventoryInstanceId: INV, locationId: 'x', evil: '1' }).success).toBe(false);
  });
  it('the fixture peer honours paging and unknown paths', () => {
    expect((fixtureResponse(`${BASE_PATH}/items?page=2&pageSize=100`).json as { data: unknown[] }).data).toEqual([]);
    expect(fixtureResponse(`${BASE_PATH}/snapshots/nope/lines`).status).toBe(404);
    expect(errorSchema.safeParse(fixtureResponse(`${BASE_PATH}/unknown`).json).success).toBe(true);
  });
});

describe('provider: GET /issues and /capabilities (what Inventory Hub reads from us)', () => {
  it('authenticates tokens by hash; revoked, expired and malformed tokens are refused', async () => {
    const admin = h.seed.actors.admin;
    const t = await runOp(h, admin, 'apiTokens.create', { name: 'IH test', inventoryInstanceId: INV });
    expect(t.token).toMatch(/^glp_[A-Za-z0-9_-]{43}$/);
    const now = new Date();
    const verify = (token: string, at = now) => h.db.tx(SYSTEM, (q) => verifyApiToken(q, token, at));
    const auth = await verify(t.token);
    expect(auth).toMatchObject({ tokenId: t.id, inventoryInstanceId: INV, scopes: ['improvement:read'] });
    expect(await verify(t.token.slice(0, -1) + (t.token.endsWith('A') ? 'B' : 'A'))).toBeNull();
    expect(await verify('glp_short')).toBeNull();
    expect(await verify("' or 1=1 --")).toBeNull();
    expect(await verify(t.token, new Date(now.getTime() + 366 * 86_400_000))).toBeNull(); // past its expiry
    // the plain token is not stored anywhere
    const stored = await h.db.tx(SYSTEM, (q) => q.query<{ token_hash: string }>(`select token_hash from gl.api_tokens where id = $1`, [t.id]));
    expect(stored[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(await runOp(h, admin, 'apiTokens.list', {}))).not.toContain(t.token.slice(4));
    await runOp(h, admin, 'apiTokens.revoke', { id: t.id });
    expect(await verify(t.token)).toBeNull();
    const caps = providerCapabilities({ instanceId: (await runOp(h, admin, 'org.get', {})).instanceId }, auth!);
    expect(single(capabilitiesSchema).parse(caps).data).toMatchObject({ product: 'gemba-loop', contractVersion: 1 });
  });

  it('returns only improvements that carry an explicit reference AND whose title is shared', async () => {
    const { worker, leader } = h.seed.actors;
    const q = (p: Partial<Parameters<typeof providerIssues>[1]> = {}) => asIntegration<Awaited<ReturnType<typeof providerIssues>>>((x) => providerIssues(x, { inventoryInstanceId: INV, locationId: 'loc-a01', page: 1, pageSize: 50, ...p }));

    const seeded = await q();
    expect(list(issueSchema).parse(seeded).total).toBe(1); // the sample "A-02 工具の定置化" (shared, referenced)
    expect(seeded.data[0]).toMatchObject({ status: 'review', locationId: 'loc-a01', itemId: 'item-001' });
    expect(Object.keys(seeded.data[0]!).sort()).toEqual(['dueDate', 'id', 'itemId', 'locationId', 'status', 'title', 'updatedAt', 'zoneId']);

    // referenced but NOT shared → invisible; shared but NOT referenced → invisible
    const hidden = await runOp(h, worker, 'improvements.create', { title: 'private note about loc-a01', assigneeId: worker.id, clientRequestId: 'ofl-test-0001' });
    await runOp(h, worker, 'refs.add', { improvementId: hidden.id, locationId: 'loc-a01' });
    await runOp(h, worker, 'improvements.create', { title: 'shared but unrelated', shareTitle: true, clientRequestId: 'ofl-test-0002' });
    expect((await q()).total).toBe(1);

    // sharing it makes it appear; newest update first, then id
    const cur = (await runOp(h, worker, 'improvements.get', { id: hidden.id })).improvement;
    await runOp(h, worker, 'improvements.update', { id: hidden.id, version: cur.version, title: 'A-01 棚の表示', description: 'secret detail', priority: 'medium', category: '5s', zoneId: null, assigneeId: worker.id, dueDate: '2026-12-24', shareTitle: true, actionTaken: '' });
    const both = await q();
    expect(both.total).toBe(2);
    expect(both.data[0]).toMatchObject({ id: hidden.id, title: 'A-01 棚の表示', dueDate: '2026-12-24', itemId: null });
    expect(JSON.stringify(both)).not.toContain('secret detail');
    expect(both.data.map((d) => d.updatedAt)).toEqual([...both.data.map((d) => d.updatedAt)].sort().reverse());

    // filters: item AND location; another instance sees nothing; paging keeps the envelope
    expect((await q({ itemId: 'item-001' })).total).toBe(1);
    expect((await q({ locationId: undefined, itemId: 'item-001' })).total).toBe(1);
    expect((await q({ locationId: 'loc-zzz' })).data).toEqual([]);
    expect(await q({ inventoryInstanceId: '99999999-9999-4999-8999-999999999999' })).toEqual({ data: [], page: 1, pageSize: 50, total: 0 });
    const p2 = await q({ page: 2, pageSize: 1 });
    expect(p2).toMatchObject({ page: 2, pageSize: 1, total: 2 });
    expect(p2.data).toHaveLength(1);

    // removing the reference removes it from the other side; the integration role can write nothing
    const refs = await runOp(h, leader, 'refs.list', { improvementId: hidden.id });
    await runOp(h, leader, 'refs.remove', { id: refs[0]!.id });
    expect((await q()).total).toBe(1);
    expect(await asIntegration<unknown[]>((x) => x.query(`update gl.improvements set title = 'pwned' returning id`))).toEqual([]);
    expect(await asIntegration<unknown[]>((x) => x.query(`select 1 from gl.users`))).toEqual([]);
    expect(await asIntegration<unknown[]>((x) => x.query(`select 1 from gl.improvement_events`))).toEqual([]);
  });
});

describe('consumer: reading Inventory Hub safely', () => {
  it('shows count figures for linked locations and keeps 0 distinct from "not counted"', async () => {
    const zone = await runOp(h, h.seed.actors.worker, 'inventory.zone', { zoneId: h.seed.zoneIds['A-01'] as string });
    expect(zone.links).toMatchObject([{ locationId: 'loc-a01', name: 'A-01 工具棚', orphan: false }]);
    expect(zone.snapshot?.id).toBe('snapshot-001');
    expect(zone.lines?.data).toMatchObject([{ id: 'line-001', quantity: 0 }]); // the unlinked old line (quantity null, no ids) is not guessed into this zone
    const all = await runOp(h, h.seed.actors.worker, 'inventory.lines', { snapshotId: 'snapshot-001' });
    expect(all.data?.map((l) => l.quantity)).toEqual([0, null]);
  });

  it('linking the same location to a second zone needs explicit confirmation; names are never auto-matched', async () => {
    const { leader, worker } = h.seed.actors;
    const zoneId = h.seed.zoneIds['A-02'] as string;
    expect((await fail(runOp(h, worker, 'zoneLinks.add', { zoneId, locationId: 'loc-a01' }))).code).toBe('FORBIDDEN');
    const first = await runOp(h, leader, 'zoneLinks.add', { zoneId, locationId: 'loc-a01' });
    expect(first).toMatchObject({ added: false, needsConfirm: true });
    expect(first.existing.map((z) => z.zoneCode)).toEqual(['A-01']);
    expect((await runOp(h, leader, 'zoneLinks.list', { zoneId })).length).toBe(0);
    expect(await runOp(h, leader, 'zoneLinks.add', { zoneId, locationId: 'loc-a01', confirmExisting: true })).toMatchObject({ added: true });
    expect((await fail(runOp(h, leader, 'zoneLinks.add', { zoneId, locationId: 'A-01 工具棚' }))).code).toBe('VALIDATION');
  });

  it('the deep link re-validates instance and target and creates nothing by itself', async () => {
    const { worker } = h.seed.actors;
    const before = (await runOp(h, worker, 'improvements.list', {})).total;
    expect(await runOp(h, worker, 'integration.issueContext', { instanceId: INV, locationId: 'loc-a01', itemId: 'item-001' })).toMatchObject({ ok: true, location: { name: 'A-01 工具棚' }, item: { sku: 'GL-001' } });
    expect(await runOp(h, worker, 'integration.issueContext', { instanceId: '99999999-9999-4999-8999-999999999999', locationId: 'loc-a01' })).toEqual({ ok: false, reason: 'instance_mismatch' });
    expect(await runOp(h, worker, 'integration.issueContext', { instanceId: INV, locationId: 'loc-nope' })).toEqual({ ok: false, reason: 'unknown_target' });
    expect((await runOp(h, worker, 'improvements.list', {})).total).toBe(before);
    expect((await fail(runOp(h, worker, 'integration.createIssue', { instanceId: '99999999-9999-4999-8999-999999999999', locationId: 'loc-a01', title: 'x', clientRequestId: 'ofl-test-0010' }))).code).toBe('FORBIDDEN');
    const made = await runOp(h, worker, 'integration.createIssue', { instanceId: INV, locationId: 'loc-a01', title: 'From the deep link', clientRequestId: 'ofl-test-0011' });
    const retry = await runOp(h, worker, 'integration.createIssue', { instanceId: INV, locationId: 'loc-a01', title: 'From the deep link', clientRequestId: 'ofl-test-0011' });
    expect(retry).toMatchObject({ id: made.id, created: false });
    expect(await runOp(h, worker, 'refs.list', { improvementId: made.id })).toHaveLength(1);
  });

  it('a slow or broken peer never breaks daily work: stale data is flagged, bad data is dropped', async () => {
    const { worker, admin } = h.seed.actors;
    const fresh = await runOp(h, worker, 'inventory.catalog', {});
    expect(fresh).toMatchObject({ stale: false, error: null });

    // within the TTL nothing is fetched at all
    h.setFetcher({ getJson: async () => { throw new Error('network must not be touched'); } });
    expect((await runOp(h, worker, 'inventory.catalog', {})).stale).toBe(false);

    // after the TTL a timeout serves the previous copy, clearly marked as stale
    h.setFetcher({ getJson: async () => { throw new Error('Timed out'); } });
    const stale = await runOp(h, worker, 'inventory.catalog', {}, later(CACHE_TTL_MS + 1000));
    expect(stale).toMatchObject({ stale: true, error: 'unreachable', fetchedAt: fresh.fetchedAt });
    expect(stale.data?.locations).toHaveLength(1);
    // …but not forever
    expect(await runOp(h, worker, 'inventory.catalog', {}, later(STALE_LIMIT_MS + 60_000))).toMatchObject({ data: null, stale: false, error: 'unreachable' });
    expect((await runOp(h, admin, 'integration.status', {})).admin?.lastError).toBe('Timed out');
    expect((await runOp(h, admin, 'integration.status', {})).status).toBe('connected');

    // 429 and a response of the wrong shape behave the same way (previous copy, flagged)
    h.setFetcher(peer(() => ({ status: 429, json: null, retryAfterSeconds: 30 })));
    expect(await runOp(h, worker, 'inventory.catalog', {}, later(CACHE_TTL_MS + 1000))).toMatchObject({ stale: true, error: 'rate_limited' });
    h.setFetcher(peer((p) => (p.includes('/items') ? { status: 200, json: { data: [{ id: 'item-001', sku: 5 }], page: 1, pageSize: 100, total: 1 } } : undefined)));
    expect(await runOp(h, worker, 'inventory.catalog', {}, later(CACHE_TTL_MS + 1000))).toMatchObject({ stale: true, error: 'invalid_response' });

    // everything else keeps working while the peer is down
    h.setFetcher({ getJson: async () => { throw new Error('Connection failed'); } });
    await runOp(h, worker, 'home.summary', {}, later(CACHE_TTL_MS + 1000));
    const imp = await runOp(h, worker, 'improvements.create', { title: 'works while the peer is down', clientRequestId: 'ofl-test-0020' });
    expect(imp.created).toBe(true);
    h.setFetcher(fixtureFetcher);
  });

  it('a revoked token drops the cache and shows nothing; reconnecting to another instance orphans old links', async () => {
    const { worker, admin, leader } = h.seed.actors;
    const zoneId = h.seed.zoneIds['A-01'] as string;
    const imp = await runOp(h, worker, 'improvements.create', { title: 'Check shelf privacy', zoneId, clientRequestId: 'ofl-test-r1-privacy' });
    await runOp(h, worker, 'refs.add', { improvementId: imp.id, locationId: 'loc-a01' });
    expect((await runOp(h, worker, 'refs.list', { improvementId: imp.id }))[0]?.label).toBe('A-01 工具棚');
    expect((await runOp(h, worker, 'inventory.zone', { zoneId })).links[0]?.name).toBe('A-01 工具棚');
    h.setFetcher(peer(() => ({ status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Authentication required', requestId: 'r' } } })));
    const gone = await runOp(h, worker, 'inventory.catalog', {}, later(CACHE_TTL_MS + 1000));
    expect(gone).toEqual({ data: null, fetchedAt: null, stale: false, error: 'unauthorized' });
    expect((await runOp(h, admin, 'integration.status', {})).status).toBe('revoked');
    expect(await h.db.tx(SYSTEM, (q) => q.query(`select 1 from gl.remote_cache`))).toEqual([]);
    expect(await runOp(h, worker, 'inventory.catalog', {})).toMatchObject({ data: null, error: 'not_connected' });
    const goneZone = await runOp(h, worker, 'inventory.zone', { zoneId });
    expect(goneZone.lines?.data ?? null).toBeNull();
    expect(goneZone.links[0]).toMatchObject({ label: null, name: null, labelHidden: true });
    expect((await runOp(h, worker, 'zoneLinks.list', { zoneId }))[0]).toMatchObject({ label: null, labelHidden: true });
    expect((await runOp(h, worker, 'refs.list', { improvementId: imp.id }))[0]).toMatchObject({ label: null, labelHidden: true });
    const detail = await runOp(h, worker, 'improvements.get', { id: imp.id });
    expect(JSON.stringify(detail.events.filter((e) => e.kind === 'ref'))).not.toContain('A-01 工具棚');
    const stored = await h.db.tx(SYSTEM, (q) => q.query<{ label: string }>(
      "select detail->'added'->>'label' as label from gl.improvement_events where improvement_id=$1 and kind='ref'", [imp.id],
    ));
    expect(stored[0]?.label).toBe('A-01 工具棚');

    // connection test failures are reported, not thrown
    h.setFetcher(fixtureFetcher);
    const wrong = (data: Record<string, unknown>) => peer((p) => (p.endsWith('/capabilities') ? { status: 200, json: { data: { ...fixtures.inventory.capabilities.data, ...data } } } : undefined));
    h.setFetcher(wrong({ product: 'gemba-loop' }));
    expect(await runOp(h, admin, 'integration.test', {})).toMatchObject({ ok: false, reason: 'wrong_product' });
    h.setFetcher(wrong({ contractVersion: 2 }));
    expect(await runOp(h, admin, 'integration.test', {})).toMatchObject({ ok: false, reason: 'unsupported_version' });
    h.setFetcher(wrong({ scopes: [] }));
    expect(await runOp(h, admin, 'integration.test', {})).toMatchObject({ ok: false, reason: 'missing_scope' });
    h.setFetcher(peer(() => ({ status: 302, json: null })));
    expect(await runOp(h, admin, 'integration.test', {})).toMatchObject({ ok: false, reason: 'unreachable' });
    expect((await runOp(h, admin, 'integration.status', {})).status).toBe('failed');

    // a different instance answers: refused until confirmed, then old mappings are flagged as orphaned (never re-matched by name)
    const other = '33333333-3333-4333-8333-333333333333';
    h.setFetcher(wrong({ instanceId: other }));
    expect(await runOp(h, admin, 'integration.test', {})).toMatchObject({ ok: false, reason: 'instance_mismatch' });
    expect(await runOp(h, admin, 'integration.test', { acceptInstanceChange: true })).toEqual({ ok: true, instanceId: other });
    const links = await runOp(h, leader, 'zoneLinks.list', {});
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((l) => l.orphan)).toBe(true);
    expect((await runOp(h, worker, 'inventory.zone', { zoneId: h.seed.zoneIds['A-01'] as string })).links[0]).toMatchObject({ orphan: true });
    h.setFetcher(fixtureFetcher);
  });

  it('only allow-listed origins can be saved; the token is stored encrypted and never returned', async () => {
    const { admin, leader } = h.seed.actors;
    expect(normalizeOrigin(' https://Inventory.Example.test/ ')).toBe('https://inventory.example.test');
    for (const bad of ['ftp://x.test', 'https://user:pw@x.test', 'https://x.test/path', 'https://x.test/?a=1', 'https://x.test/#f', 'javascript:alert(1)', 'not a url']) expect(() => normalizeOrigin(bad), bad).toThrow(AppError);
    expect((await fail(runOp(h, leader, 'integration.save', { origin: FIXTURE_ORIGIN }))).code).toBe('FORBIDDEN');
    expect((await fail(runOp(h, admin, 'integration.save', { origin: 'https://evil.example.test', token: 'x'.repeat(40) }))).code).toBe('VALIDATION');
    expect((await fail(runOp(h, admin, 'integration.save', { origin: 'http://169.254.169.254', token: 'x'.repeat(40) }))).code).toBe('VALIDATION');
    // changing the destination requires the token again
    expect((await fail(runOp(h, admin, 'integration.save', { origin: 'https://other.example.test' }))).code).toBe('VALIDATION');
    const secret = 'ih-read-token-0123456789-abcdefghijklmnop';
    await runOp(h, admin, 'integration.save', { origin: 'https://other.example.test', token: secret });
    const row = (await h.db.tx(SYSTEM, (q) => q.query<{ token_enc: string; status: string; remote_instance_id: string | null }>(`select token_enc, status, remote_instance_id from gl.connections`)))[0]!;
    expect(row).toMatchObject({ status: 'untested', remote_instance_id: null });
    expect(row.token_enc).toMatch(/^v1\./);
    expect(row.token_enc).not.toContain(secret);
    expect(await h.env.secrets.decrypt(row.token_enc)).toBe(secret);
    expect(JSON.stringify(await runOp(h, admin, 'integration.status', {}))).not.toContain(secret);
    // members can refresh health columns but can never change the destination or the token (database trigger)
    const w = h.seed.actors.worker;
    const state = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => String((e as { code?: string }).code));
    expect(await state(h.db.tx({ role: 'worker', userId: w.id }, (q) => q.query(`update gl.connections set last_error = 'x'`)))).toBe('OK');
    expect(await state(h.db.tx({ role: 'worker', userId: w.id }, (q) => q.query(`update gl.connections set origin = 'https://evil.example.test'`)))).toBe('42501');
    expect(await state(h.db.tx({ role: 'worker', userId: w.id }, (q) => q.query(`update gl.connections set token_enc = null`)))).toBe('42501');
    await runOp(h, admin, 'integration.disconnect', {});
    expect((await runOp(h, admin, 'integration.status', {})).status).toBe('disconnected');
    expect((await runOp(h, admin, 'integration.status', {})).admin?.hasToken).toBe(false);
  });
});
