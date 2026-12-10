import { z } from 'zod';
import {
  BASE_PATH,
  CONTRACT_VERSION,
  MAX_PAGE_SIZE,
  capabilitiesSchema,
  itemSchema,
  lineSchema,
  list,
  locationSchema,
  single,
  snapshotSchema,
  type Capabilities,
  type Issue,
  type RemoteItem,
  type RemoteLine,
  type RemoteLocation,
  type RemoteSnapshot,
} from '../contract/open-factory-link';
import { randomToken, safeEqual, sha256Hex } from '../crypto';
import type { Queryable } from '../db';
import { can } from '../domain/rules';
import { badState, forbidden, invalid } from '../errors';
import { assertMayEdit, createImprovement, getImprovement, logImprovementEvent } from './improvements';
import { ADMIN, ANY, STAFF, WRITERS, first, insertRow, many, must, mutation, none, query, zDay, zId, zName, zRequestId, zText, type Ctx, type OrgRow } from './kit';

const KIND = 'inventory-hub';
/** Cached remote data is "fresh" for this long; refreshes happen on view, never by background polling. */
export const CACHE_TTL_MS = 5 * 60_000;
/** On a communication failure, cached data may still be shown (marked as stale) for this long. */
export const STALE_LIMIT_MS = 24 * 3600_000;
/** After a failed fetch the peer is not contacted again for this long. */
export const FAILURE_BACKOFF_MS = 60_000;
const MAX_PAGES = 20;

interface ConnRow {
  kind: string;
  origin: string;
  linkOrigin: string | null;
  tokenEnc: string | null;
  remoteInstanceId: string | null;
  status: 'untested' | 'connected' | 'failed' | 'revoked' | 'disconnected';
  lastOkAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  version: number;
  connectionEpoch: string;
}

export interface Remote<T> {
  data: T | null;
  fetchedAt: string | null;
  /** True when the remote could not be reached and an older copy is shown. */
  stale: boolean;
  error: 'not_connected' | 'unauthorized' | 'unreachable' | 'rate_limited' | 'invalid_response' | 'instance_mismatch' | null;
}

const getConn = (q: Queryable, lock?: 'share' | 'update') => first<ConnRow>(q, `select kind, origin, link_origin, token_enc, remote_instance_id, status, last_ok_at, last_checked_at, last_error, version, connection_epoch from gl.connections where kind = $1` + (lock === 'share' ? ' for share' : lock === 'update' ? ' for update' : ''), [KIND]);
const connectionArgs = (conn: ConnRow) => [KIND, conn.connectionEpoch, conn.version, conn.origin, conn.tokenEnc, conn.status];
const sameConnection = `kind = $1 and connection_epoch = $2 and version = $3 and origin = $4 and token_enc is not distinct from $5 and status = $6`;
const staleHandshake = () => ({ ok: false as const, reason: 'connection_changed', message: 'Connection changed during the test. Test the current settings again.' });
const showPeerLabel = (conn: ConnRow | undefined, instanceId: string) =>
  conn?.status === 'connected' && conn.remoteInstanceId === instanceId;
function presentedLabel<T extends { label: string; instanceId: string }>(row: T, conn: ConnRow | undefined) {
  const labelHidden = !showPeerLabel(conn, row.instanceId);
  return { ...row, label: labelHidden ? null : row.label, labelHidden };
}

/** Accepts only a bare origin: no credentials, path, query or fragment. */
export function normalizeOrigin(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw invalid('Enter a full origin such as https://inventory.example.internal');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw invalid('Only http(s) origins are supported');
  if (url.username || url.password) throw invalid('Credentials in the URL are not allowed');
  if (url.hash || url.search || (url.pathname !== '/' && url.pathname !== '')) throw invalid('Enter the origin only (no path, query or fragment)');
  return url.origin;
}

class RemoteFailure extends Error {
  constructor(readonly reason: NonNullable<Remote<unknown>['error']>, message: string) {
    super(message);
  }
}

async function remoteGet<S extends z.ZodType>(ctx: Pick<Ctx, 'env'>, conn: ConnRow, path: string, schema: S): Promise<z.output<S>> {
  if (!conn.tokenEnc) throw new RemoteFailure('not_connected', 'No token stored');
  if (!ctx.env.allowedOrigins.includes(conn.origin)) throw new RemoteFailure('not_connected', 'Origin is no longer on the server allow-list');
  // A token encrypted with a previous GL_SECRET_KEY cannot be read any more: that is "not connected", not a server error.
  const token = await ctx.env.secrets.decrypt(conn.tokenEnc).catch(() => {
    throw new RemoteFailure('not_connected', 'The stored token cannot be decrypted (was GL_SECRET_KEY changed?). Enter the token again.');
  });
  let res;
  try {
    res = await ctx.env.fetcher.getJson(conn.origin, `${BASE_PATH}${path}`, token);
  } catch (e) {
    // Fetcher errors are already sanitised (no token, no internal address details).
    throw new RemoteFailure('unreachable', e instanceof Error ? e.message : 'Request failed');
  }
  if (res.status === 401 || res.status === 403) throw new RemoteFailure('unauthorized', `Remote answered ${res.status}`);
  if (res.status === 429) throw new RemoteFailure('rate_limited', `Remote is rate limiting${res.retryAfterSeconds ? ` (retry after ${res.retryAfterSeconds}s)` : ''}`);
  if (res.status !== 200) throw new RemoteFailure('unreachable', `Remote answered ${res.status}`);
  const parsed = schema.safeParse(res.json);
  if (!parsed.success) throw new RemoteFailure('invalid_response', 'Remote response does not match Open Factory Link v1');
  return parsed.data;
}

async function fetchAll<T extends z.ZodType>(ctx: Pick<Ctx, 'env'>, conn: ConnRow, path: string, item: T): Promise<z.output<T>[]> {
  const out: z.output<T>[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await remoteGet(ctx, conn, `${path}?page=${page}&pageSize=${MAX_PAGE_SIZE}`, list(item));
    out.push(...(res.data as z.output<T>[]));
    if (res.data.length === 0 || out.length >= res.total) break;
  }
  return out;
}

// Lock order: first the connection row, then its cache and provider keys. An update that matches no row
// must not alter any of them. Compare the row incarnation as well as the mutable settings snapshot.
async function setFailure(q: Queryable, conn: ConnRow, status: 'revoked' | 'failed', error: string, clearCache = false): Promise<boolean> {
  const rows = await q.query(
    `update gl.connections set status = $7, last_checked_at = now(), last_error = $8, version = version + 1
     where ${sameConnection} returning kind`, [...connectionArgs(conn), status, error],
  );
  if (rows.length && clearCache) await q.query(`delete from gl.remote_cache where kind = $1`, [KIND]);
  return rows.length > 0;
}

/** Never store or show a delayed response after the corresponding settings or access changed. */
async function stillCurrent(q: Queryable, conn: ConnRow, outcome: { ok: true } | { ok: false; error: string }): Promise<boolean> {
  const rows = await q.query(
    `update gl.connections set last_checked_at = now(), last_ok_at = case when $7 then now() else last_ok_at end, last_error = $8
     where ${sameConnection} and status = 'connected' and remote_instance_id = $9 returning kind`,
    [...connectionArgs(conn), outcome.ok, outcome.ok ? null : outcome.error, conn.remoteInstanceId],
  );
  return rows.length > 0;
}

/**
 * Read-through cache keyed by connection + remote instance.
 * - fresh copy → served without a network call
 * - auth failure → cache is deleted and nothing is shown
 * - communication failure → an older copy (≤ 24 h) is served and flagged as stale
 * - revoked or changed while the request was in flight → nothing is stored and nothing is shown
 * A remote outage never throws: daily work must not depend on the other system.
 */
async function cached<T>(ctx: Pick<Ctx, 'q' | 'env' | 'now'>, key: string, loader: (conn: ConnRow) => Promise<T>): Promise<Remote<T>> {
  const conn = await getConn(ctx.q);
  if (!conn || conn.status !== 'connected' || !conn.remoteInstanceId) return { data: null, fetchedAt: null, stale: false, error: 'not_connected' };
  const row = await first<{ payload: T; fetchedAt: string; instanceId: string }>(ctx.q, `select payload, fetched_at, instance_id from gl.remote_cache where kind = $1 and key = $2`, [KIND, key]);
  const usable = row && row.instanceId === conn.remoteInstanceId ? row : undefined;
  const age = usable ? ctx.now.getTime() - Date.parse(usable.fetchedAt) : Infinity;
  if (usable && age < CACHE_TTL_MS) return { data: usable.payload, fetchedAt: usable.fetchedAt, stale: false, error: null };
  // Back off after a failure: while the peer is down, screens must not wait for a timeout on every view
  // (the request holds a database connection while it waits).
  const sinceFailure = conn.lastError && conn.lastCheckedAt ? ctx.now.getTime() - Date.parse(conn.lastCheckedAt) : Infinity;
  if (sinceFailure >= 0 && sinceFailure < FAILURE_BACKOFF_MS) {
    return usable && age < STALE_LIMIT_MS ? { data: usable.payload, fetchedAt: usable.fetchedAt, stale: true, error: 'unreachable' } : { data: null, fetchedAt: null, stale: false, error: 'unreachable' };
  }
  let data: T;
  try {
    data = await loader(conn);
  } catch (e) {
    if (!(e instanceof RemoteFailure)) throw e;
    if (e.reason === 'unauthorized') {
      await setFailure(ctx.q, conn, 'revoked', e.message, true);
      return { data: null, fetchedAt: null, stale: false, error: 'unauthorized' };
    }
    // The older copy was read before the request went out: it may be shown only if access still stands.
    if (!(await stillCurrent(ctx.q, conn, { ok: false, error: e.message }))) return { data: null, fetchedAt: null, stale: false, error: 'not_connected' };
    if (usable && age < STALE_LIMIT_MS) return { data: usable.payload, fetchedAt: usable.fetchedAt, stale: true, error: e.reason };
    return { data: null, fetchedAt: null, stale: false, error: e.reason };
  }
  if (!(await stillCurrent(ctx.q, conn, { ok: true }))) return { data: null, fetchedAt: null, stale: false, error: 'not_connected' };
  await ctx.q.query(
    `insert into gl.remote_cache (kind, key, instance_id, payload, fetched_at) values ($1, $2, $3, $4::text::jsonb, $5)
     on conflict (kind, key) do update set instance_id = excluded.instance_id, payload = excluded.payload, fetched_at = excluded.fetched_at`,
    [KIND, key, conn.remoteInstanceId, JSON.stringify(data), ctx.now.toISOString()],
  );
  return { data, fetchedAt: ctx.now.toISOString(), stale: false, error: null };
}

const catalog = (ctx: Pick<Ctx, 'q' | 'env' | 'now'>) =>
  cached(ctx, 'catalog', async (conn) => ({ locations: await fetchAll(ctx, conn, '/locations', locationSchema), items: await fetchAll(ctx, conn, '/items', itemSchema) }) as { locations: RemoteLocation[]; items: RemoteItem[] });
const snapshots = (ctx: Pick<Ctx, 'q' | 'env' | 'now'>) => cached(ctx, 'snapshots', (conn) => fetchAll(ctx, conn, '/snapshots', snapshotSchema) as Promise<RemoteSnapshot[]>);
const lines = (ctx: Pick<Ctx, 'q' | 'env' | 'now'>, snapshotId: string) =>
  cached(ctx, `lines:${snapshotId}`, (conn) => fetchAll(ctx, conn, `/snapshots/${encodeURIComponent(snapshotId)}/lines`, lineSchema) as Promise<RemoteLine[]>);

async function describeRef(ctx: Pick<Ctx, 'q' | 'env' | 'now'>, ref: { locationId?: string | null; itemId?: string | null; snapshotId?: string | null; lineId?: string | null }): Promise<string> {
  const parts: string[] = [];
  const cat = (await catalog(ctx)).data;
  if (ref.locationId) parts.push(cat?.locations.find((l) => l.id === ref.locationId)?.name ?? ref.locationId);
  if (ref.itemId) {
    const it = cat?.items.find((x) => x.id === ref.itemId);
    parts.push(it ? `${it.sku} ${it.name}` : ref.itemId);
  }
  if (ref.snapshotId && ref.lineId) {
    const line = (await lines(ctx, ref.snapshotId)).data?.find((l) => l.id === ref.lineId);
    parts.push(line ? `${line.sku} ${line.name}` : `${ref.snapshotId}/${ref.lineId}`);
  }
  return parts.join(' / ').slice(0, 200);
}

const refInput = z.strictObject({
  locationId: z.string().min(1).max(200).nullable().default(null),
  itemId: z.string().min(1).max(200).nullable().default(null),
  snapshotId: z.string().min(1).max(200).nullable().default(null),
  lineId: z.string().min(1).max(200).nullable().default(null),
});

async function addRef(ctx: Ctx, improvementId: string, ref: z.output<typeof refInput>): Promise<{ id: string }> {
  const conn = await getConn(ctx.q);
  if (!conn?.remoteInstanceId || conn.status !== 'connected') throw badState('Inventory Hub is not connected');
  if (!ref.locationId && !ref.itemId && !(ref.snapshotId && ref.lineId)) throw invalid('Choose a location, an item or a count line');
  if ((ref.snapshotId === null) !== (ref.lineId === null)) throw invalid('A count line needs both snapshot and line');
  const label = await describeRef(ctx, ref);
  const current = await getConn(ctx.q);
  if (!showPeerLabel(current, conn.remoteInstanceId) || current?.version !== conn.version || current.connectionEpoch !== conn.connectionEpoch) throw badState('Inventory Hub is not connected');
  const row = await insertRow<{ id: string }>(ctx.q, 'improvement_refs', {
    improvement_id: improvementId,
    instance_id: conn.remoteInstanceId,
    location_id: ref.locationId,
    item_id: ref.itemId,
    snapshot_id: ref.snapshotId,
    line_id: ref.lineId,
    label,
    created_by: ctx.actor.id,
  });
  await logImprovementEvent(ctx, improvementId, 'ref', { added: { ...ref, label } });
  return { id: row.id };
}

export const integrationOps = {
  'integration.status': query(ANY, none, async (ctx) => {
    const conn = await getConn(ctx.q);
    const admin = can.administer(ctx.actor);
    return {
      configured: Boolean(conn),
      status: conn?.status ?? ('disconnected' as const),
      remoteInstanceId: conn?.remoteInstanceId ?? null,
      lastOkAt: conn?.lastOkAt ?? null,
      lastCheckedAt: conn?.lastCheckedAt ?? null,
      linkOrigin: conn?.linkOrigin ?? null,
      /** In /demo the "connection" is a mock that replays the shared contract fixtures; nothing leaves the browser. */
      mock: ctx.env.mode === 'demo',
      admin: admin ? { origin: conn?.origin ?? null, hasToken: Boolean(conn?.tokenEnc), lastError: conn?.lastError ?? null, allowedOrigins: ctx.env.allowedOrigins, instanceId: ctx.org.instanceId } : null,
    };
  }),

  /** Stores the peer. The origin must be on the server-side allow-list; changing it always requires the token again. */
  'integration.save': mutation(ADMIN, z.strictObject({ origin: z.string().max(300), linkOrigin: z.string().max(300).nullable().default(null), token: z.string().min(20).max(500).optional() }), async (ctx, i) => {
    const origin = normalizeOrigin(i.origin);
    if (!ctx.env.allowedOrigins.includes(origin)) throw invalid('This origin is not on the server allow-list. Ask the server operator to add it to GL_INTEGRATION_ORIGINS.');
    const linkOrigin = i.linkOrigin ? normalizeOrigin(i.linkOrigin) : origin;
    if (!ctx.env.allowedOrigins.includes(linkOrigin)) throw invalid('The link origin must also be on the server allow-list');
    const prev = await getConn(ctx.q, 'update');
    const originChanged = !prev || prev.origin !== origin;
    if (originChanged && !i.token) throw invalid('Enter the token again when the destination changes');
    const tokenEnc = i.token ? await ctx.env.secrets.encrypt(i.token) : (prev?.tokenEnc ?? null);
    await ctx.q.query(
      `insert into gl.connections (kind, origin, link_origin, token_enc, status, updated_by) values ($1, $2, $3, $4, 'untested', $5)
       on conflict (kind) do update set origin = excluded.origin, link_origin = excluded.link_origin, token_enc = excluded.token_enc, status = 'untested',
         remote_instance_id = case when $6 then null else gl.connections.remote_instance_id end, last_error = null, updated_by = excluded.updated_by, version = gl.connections.version + 1`,
      [KIND, origin, linkOrigin, tokenEnc, ctx.actor.id, originChanged],
    );
    if (originChanged) await ctx.q.query('update gl.api_tokens set revoked_at = now() where revoked_at is null');
    await ctx.q.query(`delete from gl.remote_cache where kind = $1`, [KIND]);
    return { ok: true };
  }),

  /** Checks product, contract version, scope and instance identity before the connection is used. */
  'integration.test': mutation(ADMIN, z.strictObject({ acceptInstanceChange: z.boolean().default(false) }), async (ctx, i) => {
    const conn = await getConn(ctx.q);
    if (!conn) throw badState('Save a connection first');
    let caps: Capabilities;
    try {
      caps = (await remoteGet(ctx, conn, '/capabilities', single(capabilitiesSchema))).data;
    } catch (e) {
      if (!(e instanceof RemoteFailure)) throw e;
      const refused = e.reason === 'unauthorized';
      if (!(await setFailure(ctx.q, conn, refused ? 'revoked' : 'failed', e.message, refused))) return staleHandshake();
      return { ok: false as const, reason: e.reason, message: e.message };
    }
    const fail = async (reason: string, message: string, clearCache = false) => {
      if (!(await setFailure(ctx.q, conn, 'failed', message, clearCache))) return staleHandshake();
      return { ok: false as const, reason, message };
    };
    if (caps.product !== 'inventory-hub') return fail('wrong_product', `Expected inventory-hub, got ${caps.product}`);
    if (caps.contractVersion !== CONTRACT_VERSION) return fail('unsupported_version', `Unsupported contract version ${caps.contractVersion}`);
    if (!caps.scopes.includes('inventory:read')) return fail('missing_scope', 'The token lacks the inventory:read scope', true);
    if (conn.remoteInstanceId && conn.remoteInstanceId !== caps.instanceId && !i.acceptInstanceChange) {
      return fail('instance_mismatch', 'A different Inventory Hub instance answered. Confirm to switch; existing mappings will need to be re-created.');
    }
    const accepted = await ctx.q.query(
      `update gl.connections set remote_instance_id = $7, status = 'connected', last_ok_at = now(), last_checked_at = now(), last_error = null, version = version + 1
       where ${sameConnection} and nullif(token_enc, '') is not null returning kind`, [...connectionArgs(conn), caps.instanceId],
    );
    if (!accepted.length) return staleHandshake();
    await ctx.q.query(`delete from gl.remote_cache where kind = $1 and instance_id <> $2`, [KIND, caps.instanceId]);
    await ctx.q.query('update gl.api_tokens set revoked_at = now() where inventory_instance_id <> $1 and revoked_at is null', [caps.instanceId]);
    return { ok: true as const, instanceId: caps.instanceId };
  }),

  /** Forgets the token and the cached data. Mappings are kept (shown as inactive) so a reconnect to the same instance restores them. */
  'integration.disconnect': mutation(ADMIN, none, async (ctx) => {
    await ctx.q.query(`update gl.connections set token_enc = null, status = 'disconnected', last_error = null, version = version + 1 where kind = $1`, [KIND]);
    await ctx.q.query('update gl.api_tokens set revoked_at = now() where revoked_at is null');
    await ctx.q.query(`delete from gl.remote_cache where kind = $1`, [KIND]);
    return { ok: true };
  }),

  'inventory.catalog': query(ANY, none, async (ctx) => catalog(ctx)),
  'inventory.snapshots': query(ANY, none, async (ctx) => snapshots(ctx)),
  'inventory.lines': query(ANY, z.strictObject({ snapshotId: z.string().min(1).max(200) }), async (ctx, i) => lines(ctx, i.snapshotId)),

  /** Physical-count figures for the locations linked to a zone, from the latest exported snapshot. Counts are not live stock. */
  'inventory.zone': query(ANY, z.strictObject({ zoneId: zId }), async (ctx, i) => {
    const conn = await getConn(ctx.q);
    const links = await many<{ id: string; instanceId: string; locationId: string; label: string }>(ctx.q, `select id, instance_id, location_id, label from gl.zone_links where zone_id = $1 order by label, id`, [i.zoneId]);
    if (links.length === 0 || !conn) return { links: [], snapshot: null, lines: null as Remote<RemoteLine[]> | null };
    const cat = await catalog(ctx);
    const snaps = await snapshots(ctx);
    const latest = snaps.data?.[0] ?? null;
    const all = latest ? await lines(ctx, latest.id) : null;
    // One of these reads may itself have discovered a revoked token. Do not project the
    // earlier connection state, and do not let an old instance's names reappear after switching.
    const current = await getConn(ctx.q);
    const sameRead = current?.status === 'connected' && current.version === conn.version && current.connectionEpoch === conn.connectionEpoch;
    const visible = sameRead ? current : undefined;
    const active = new Set(links.filter((l) => showPeerLabel(visible, l.instanceId)).map((l) => l.locationId));
    return {
      links: links.map((l) => {
        const loc = showPeerLabel(visible, l.instanceId) ? cat.data?.locations.find((x) => x.id === l.locationId) : undefined;
        const shown = presentedLabel(l, visible);
        return {
          ...shown,
          name: loc?.name ?? shown.label,
          // Orphaned: mapped to another instance, or the location no longer exists remotely. Never re-matched by name.
          orphan: l.instanceId !== (current?.remoteInstanceId ?? null) || (sameRead && cat.data !== null && !loc),
          inactive: loc ? !loc.active : false,
        };
      }),
      snapshot: sameRead ? latest : null,
      lines: sameRead && all ? { ...all, data: all.data ? all.data.filter((ln) => ln.locationId !== null && active.has(ln.locationId)).slice(0, 200) : null } : null,
    };
  }),

  'zoneLinks.list': query(ANY, z.strictObject({ zoneId: zId.optional() }), async (ctx, i) => {
    const conn = await getConn(ctx.q);
    const rows = await many<{ id: string; zoneId: string; zoneCode: string; zoneName: string; instanceId: string; locationId: string; label: string }>(
      ctx.q,
      `select l.id, l.zone_id, z.code as zone_code, z.name as zone_name, l.instance_id, l.location_id, l.label from gl.zone_links l join gl.zones z on z.id = l.zone_id
        where ($1::uuid is null or l.zone_id = $1) order by z.code, l.label, l.id`,
      [i.zoneId ?? null],
    );
    return rows.map((r) => ({ ...presentedLabel(r, conn), orphan: r.instanceId !== (conn?.remoteInstanceId ?? null) }));
  }),

  /** Links a zone to a storage location (many-to-many). An existing mapping of the same location must be confirmed explicitly. */
  'zoneLinks.add': mutation(STAFF, z.strictObject({ zoneId: zId, locationId: z.string().min(1).max(200), confirmExisting: z.boolean().default(false) }), async (ctx, i) => {
    const conn = await getConn(ctx.q);
    if (!conn?.remoteInstanceId || conn.status !== 'connected') throw badState('Inventory Hub is not connected');
    const loc = (await catalog(ctx)).data?.locations.find((l) => l.id === i.locationId);
    if (!loc) throw invalid('Unknown storage location');
    const existing = await many<{ zoneCode: string; zoneName: string }>(
      ctx.q,
      `select z.code as zone_code, z.name as zone_name from gl.zone_links l join gl.zones z on z.id = l.zone_id where l.instance_id = $1 and l.location_id = $2 and l.zone_id <> $3`,
      [conn.remoteInstanceId, i.locationId, i.zoneId],
    );
    if (existing.length > 0 && !i.confirmExisting) return { added: false as const, needsConfirm: true as const, existing };
    await ctx.q.query(
      `insert into gl.zone_links (zone_id, instance_id, location_id, label, created_by) values ($1, $2, $3, $4, $5) on conflict (zone_id, instance_id, location_id) do update set label = excluded.label`,
      [i.zoneId, conn.remoteInstanceId, i.locationId, loc.name.slice(0, 200), ctx.actor.id],
    );
    return { added: true as const, needsConfirm: false as const, existing };
  }),

  'zoneLinks.remove': mutation(STAFF, z.strictObject({ id: zId }), async (ctx, i) => {
    await ctx.q.query(`delete from gl.zone_links where id = $1`, [i.id]);
    return { ok: true };
  }),

  'refs.list': query(ANY, z.strictObject({ improvementId: zId }), async (ctx, i) => {
    const conn = await getConn(ctx.q);
    const rows = await many<{ id: string; instanceId: string; locationId: string | null; itemId: string | null; snapshotId: string | null; lineId: string | null; label: string; createdAt: string }>(
      ctx.q,
      `select id, instance_id, location_id, item_id, snapshot_id, line_id, label, created_at from gl.improvement_refs where improvement_id = $1 order by created_at, id`,
      [i.improvementId],
    );
    return rows.map((r) => ({ ...presentedLabel(r, conn), orphan: r.instanceId !== (conn?.remoteInstanceId ?? null) }));
  }),

  /** Attaches an explicit, human-confirmed reference. Auditable and removable; the remote data itself is never changed. */
  'refs.add': mutation(WRITERS, refInput.extend({ improvementId: zId }), async (ctx, i) => {
    const { improvementId, ...ref } = i;
    assertMayEdit(ctx, await getImprovement(ctx, improvementId));
    return addRef(ctx, improvementId, ref);
  }),

  'refs.remove': mutation(WRITERS, z.strictObject({ id: zId }), async (ctx, i) => {
    const ref = await must<{ improvementId: string; label: string }>(ctx.q, 'reference', `select improvement_id, label from gl.improvement_refs where id = $1`, [i.id]);
    assertMayEdit(ctx, await getImprovement(ctx, ref.improvementId));
    await ctx.q.query(`delete from gl.improvement_refs where id = $1`, [i.id]);
    await logImprovementEvent(ctx, ref.improvementId, 'ref', { removed: { id: i.id, label: ref.label } });
    return { ok: true };
  }),

  /** Deep link target `/integrations/inventory-hub/new-issue`: re-validates the instance and resolves labels. Opening the link creates nothing. */
  'integration.issueContext': query(WRITERS, z.strictObject({ instanceId: z.uuid(), locationId: z.string().max(200).optional(), itemId: z.string().max(200).optional() }), async (ctx, i) => {
    if (!i.locationId && !i.itemId) throw invalid('locationId or itemId is required');
    const conn = await getConn(ctx.q);
    if (!conn?.remoteInstanceId || conn.status !== 'connected') return { ok: false as const, reason: 'not_connected' as const };
    if (conn.remoteInstanceId !== i.instanceId) return { ok: false as const, reason: 'instance_mismatch' as const };
    const cat = await catalog(ctx);
    const location = i.locationId ? (cat.data?.locations.find((l) => l.id === i.locationId) ?? null) : null;
    const item = i.itemId ? (cat.data?.items.find((x) => x.id === i.itemId) ?? null) : null;
    if ((i.locationId && !location) || (i.itemId && !item)) return { ok: false as const, reason: cat.data ? ('unknown_target' as const) : ('unreachable' as const) };
    const locId = i.locationId ?? item?.locationId ?? null;
    const zones = locId
      ? await many<{ id: string; code: string; name: string }>(ctx.q, `select z.id, z.code, z.name from gl.zone_links l join gl.zones z on z.id = l.zone_id where l.instance_id = $1 and l.location_id = $2 and z.active order by z.code`, [i.instanceId, locId])
      : [];
    return { ok: true as const, location, item, zones, stale: cat.stale };
  }),

  /** Saves the improvement the user confirmed on the deep-link form, together with its reference, atomically. */
  'integration.createIssue': mutation(
    WRITERS,
    z.strictObject({
      instanceId: z.uuid(),
      locationId: z.string().min(1).max(200).nullable().default(null),
      itemId: z.string().min(1).max(200).nullable().default(null),
      title: zName(160),
      description: zText(4000).default(''),
      priority: z.enum(['low', 'medium', 'high']).default('medium'),
      zoneId: zId.nullable().default(null),
      dueDate: zDay.nullable().default(null),
      shareTitle: z.boolean().default(true),
      clientRequestId: zRequestId,
    }),
    async (ctx, i) => {
      const conn = await getConn(ctx.q);
      if (!conn?.remoteInstanceId || conn.remoteInstanceId !== i.instanceId) throw forbidden('This link belongs to a different Inventory Hub instance');
      const imp = await createImprovement(ctx, { title: i.title, description: i.description, priority: i.priority, category: '5s', zoneId: i.zoneId, dueDate: i.dueDate, shareTitle: i.shareTitle, clientRequestId: i.clientRequestId });
      if (imp.created) await addRef(ctx, imp.id, { locationId: i.locationId, itemId: i.itemId, snapshotId: null, lineId: null });
      return imp;
    },
  ),

  // ---------------------------------------------------------------- provider tokens (we are the provider)
  'apiTokens.list': query(ADMIN, none, async (ctx) =>
    many<{ id: string; name: string; scopes: string[]; inventoryInstanceId: string | null; expiresAt: string | null; lastUsedAt: string | null; revokedAt: string | null; createdAt: string }>(
      ctx.q,
      `select id, name, scopes, inventory_instance_id, expires_at, last_used_at, revoked_at, created_at from gl.api_tokens order by created_at desc`,
    ),
  ),

  /** The token is shown exactly once. Only its SHA-256 hash is stored. */
  'apiTokens.create': mutation(ADMIN, z.strictObject({ name: zName(), inventoryInstanceId: z.uuid(), expiresInDays: z.number().int().min(1).max(3650).nullable().default(365) }), async (ctx, i) => {
    const connection = await getConn(ctx.q, 'share');
    if (!connection?.tokenEnc?.trim() || !showPeerLabel(connection, i.inventoryInstanceId)) throw badState('Verify this Inventory Hub connection before issuing a scoped token');
    const token = randomToken('glp_');
    const row = await insertRow<{ id: string }>(ctx.q, 'api_tokens', {
      name: i.name,
      token_hash: await sha256Hex(token),
      inventory_instance_id: i.inventoryInstanceId,
      expires_at: i.expiresInDays ? new Date(ctx.now.getTime() + i.expiresInDays * 86_400_000).toISOString() : null,
      created_by: ctx.actor.id,
    });
    return { id: row.id, token };
  }),

  'apiTokens.revoke': mutation(ADMIN, z.strictObject({ id: zId }), async (ctx, i) => {
    await ctx.q.query(`update gl.api_tokens set revoked_at = now() where id = $1 and revoked_at is null`, [i.id]);
    return { ok: true };
  }),
};

// ------------------------------------------------------------------ provider side (called by the REST routes)
export interface ProviderAuth {
  tokenId: string;
  inventoryInstanceId: string;
  scopes: string[];
}

/** Looks a bearer token up by hash (system context). Returns null for unknown, revoked or expired tokens. */
export async function verifyApiToken(q: Queryable, token: string, now: Date): Promise<ProviderAuth | null> {
  if (!/^glp_[A-Za-z0-9_-]{40,}$/.test(token)) return null;
  const hash = await sha256Hex(token);
  const row = await first<{ id: string; tokenHash: string; scopes: string[]; inventoryInstanceId: string | null; expiresAt: string | null; revokedAt: string | null }>(q, `select id, token_hash, scopes, inventory_instance_id, expires_at, revoked_at from gl.api_tokens where token_hash = $1`, [hash]);
  if (!row || !row.inventoryInstanceId || !safeEqual(row.tokenHash, hash)) return null;
  if (row.revokedAt || (row.expiresAt && Date.parse(row.expiresAt) <= now.getTime())) return null;
  await q.query(`update gl.api_tokens set last_used_at = now() where id = $1`, [row.id]);
  return { tokenId: row.id, inventoryInstanceId: row.inventoryInstanceId, scopes: row.scopes };
}

export function providerCapabilities(org: Pick<OrgRow, 'instanceId'>, auth: ProviderAuth): { data: Capabilities } {
  return { data: { product: 'gemba-loop', contractVersion: CONTRACT_VERSION, instanceId: org.instanceId, scopes: auth.scopes } };
}

/**
 * GET /issues — runs in the `integration` RLS role, which can only see improvements that carry an explicit
 * external reference and whose short title the user agreed to share. No personal data, notes or photos.
 */
export async function providerIssues(q: Queryable, p: { inventoryInstanceId: string; locationId?: string; itemId?: string; page: number; pageSize: number }): Promise<{ data: Issue[]; page: number; pageSize: number; total: number }> {
  const params = [p.inventoryInstanceId, p.locationId ?? null, p.itemId ?? null];
  const base = `
    from gl.improvements i
    join lateral (select r.location_id, r.item_id from gl.improvement_refs r
                   where r.improvement_id = i.id and r.instance_id = $1
                     and ($2::text is null or r.location_id = $2) and ($3::text is null or r.item_id = $3)
                   order by r.created_at, r.id limit 1) r on true
    where i.share_title`;
  const total = Number((await q.query<{ n: number }>(`select count(*)::int as n ${base}`, params))[0]?.n ?? 0);
  const rows = await q.query<{ id: string; title: string; status: Issue['status']; due_date: string | null; updated_at: string; zone_id: string | null; location_id: string | null; item_id: string | null }>(
    `select i.id, i.title, i.status, i.due_date, i.updated_at, i.zone_id, r.location_id, r.item_id ${base} order by i.updated_at desc, i.id asc limit $4 offset $5`,
    [...params, p.pageSize, (p.page - 1) * p.pageSize],
  );
  return {
    data: rows.map((r) => ({ id: r.id, title: r.title, status: r.status, dueDate: r.due_date, updatedAt: r.updated_at, zoneId: r.zone_id, locationId: r.location_id, itemId: r.item_id })),
    page: p.page,
    pageSize: p.pageSize,
    total,
  };
}
