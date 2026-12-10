import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GET } from '@/app/api/v1/attachments/[id]/route';
import { floorScene } from '@/core/demo/png';
import type { Actor } from '@/core/domain/rules';
import { runOp, withCtx } from '@/core/ops';
import { addAttachment } from '@/core/ops/records';
import { login, setPasswordFor } from '@/server/auth';
import { parseConfig } from '@/server/config';
import { SESSION_COOKIE } from '@/server/http';
import { createHarness, type Harness } from '../helpers/harness';

/**
 * The photo endpoint as a browser sees it: the real route handler, a real session cookie, row-level security.
 * Synthetic data only. The handler is given this test's database through the process-wide runtime slot.
 */
const RUNTIME = Symbol.for('gemba-loop.runtime');
const slot = globalThis as unknown as Record<symbol, unknown>;
const PW = 'synthetic test password';
const PNG = floorScene(0.4, 3, 32, 24);

let h: Harness;
const session: Record<string, string> = {};

const get = (id: string, token?: string) =>
  GET(new NextRequest(`http://localhost/api/v1/attachments/${id}`, token ? { headers: { cookie: `${SESSION_COOKIE}=${token}` } } : undefined), { params: Promise.resolve({ id }) });
const photoOn = async (who: Actor, zone: string, n: number) => {
  const imp = await runOp(h, who, 'improvements.create', { title: `Photo cache test ${n}`, zoneId: h.seed.zoneIds[zone]!, clientRequestId: `photo-http-${String(n).padStart(4, '0')}` });
  return withCtx(h, who, (c) => addAttachment(c, { ownerType: 'improvement', ownerId: imp.id, kind: 'evidence', bytes: PNG, mime: 'image/png' }));
};
/** A refusal must not be storable either, and must not carry the picture. */
const expectRefusal = async (res: Response, status: number) => {
  expect(res.status).toBe(status);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('content-type')).toContain('application/json');
  const body = new Uint8Array(await res.arrayBuffer());
  expect(Array.from(body.slice(0, 4))).not.toEqual(Array.from(PNG.slice(0, 4)));
  expect(body.byteLength).toBeLessThan(PNG.byteLength);
};

beforeAll(async () => {
  h = await createHarness();
  for (const [key, loginId] of [['worker', 'tanaka@demo.invalid'], ['worker3', 'takahashi@demo.invalid']] as const) {
    await setPasswordFor(h.db, h.seed.actors[key].id, PW);
    session[key] = (await login(h.db, { login: loginId, password: PW }, null)).token;
  }
  slot[RUNTIME] = Promise.resolve({ db: h.db, env: h.env, config: parseConfig({ GL_DB: 'pglite' }), reconciledDay: null });
});
afterAll(async () => {
  delete slot[RUNTIME];
  await h.close();
});

describe('photo responses over HTTP', () => {
  it('serves a visible photo as private, no-store: nothing for a browser or proxy to keep', async () => {
    const att = await photoOn(h.seed.actors.worker3, 'B-03', 1);
    const res = await get(att.id, session.worker3);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('etag')).toBeNull();
    expect(res.headers.get('last-modified')).toBeNull();
    expect(res.headers.get('expires')).toBeNull();
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(Array.from(PNG));
  });

  it('refuses a photo of a zone restricted to another team, and anyone without a session', async () => {
    // B-03 belongs to the logistics team only (worker3); "worker" is in the manufacturing team
    const restricted = await photoOn(h.seed.actors.worker3, 'B-03', 2);
    await expectRefusal(await get(restricted.id, session.worker), 404);
    await expectRefusal(await get(restricted.id), 401);
    await expectRefusal(await get(restricted.id, 'not-a-session-token'), 401);
    // control: the same session does read a photo of a zone it may see, so the 404 above is the zone rule
    const open = await photoOn(h.seed.actors.worker, 'A-01', 3);
    expect((await get(open.id, session.worker)).status).toBe(200);
    expect((await get(restricted.id, session.worker3)).status).toBe(200);
  });

  it('answers 404 as soon as the photo, or its stored file, is deleted', async () => {
    const worker3 = h.seed.actors.worker3;
    const att = await photoOn(worker3, 'B-03', 4);
    expect((await get(att.id, session.worker3)).status).toBe(200);
    await runOp(h, worker3, 'attachments.delete', { id: att.id });
    await expectRefusal(await get(att.id, session.worker3), 404);

    // the record is still there but the file behind it is gone
    const orphan = await photoOn(worker3, 'B-03', 5);
    expect((await get(orphan.id, session.worker3)).status).toBe(200);
    await h.db.owner((q) => q.query(`delete from gl.blobs where key = (select storage_key from gl.attachments where id = $1)`, [orphan.id]));
    await expectRefusal(await get(orphan.id, session.worker3), 404);
    await expectRefusal(await get('not-an-id', session.worker3), 404);
  });
});
