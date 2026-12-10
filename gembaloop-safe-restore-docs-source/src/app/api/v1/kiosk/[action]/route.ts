import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { randomToken, sha256Hex } from '@/core/crypto';
import { SYSTEM } from '@/core/db';
import { todayIn } from '@/core/domain/dates';
import { AppError, invalid, notFound } from '@/core/errors';
import { kioskBoard } from '@/core/ops/insights';
import { loadOrg } from '@/core/ops/kit';
import { enforceRate } from '@/server/auth';
import { assertSameOrigin, clientKey, handle, isHttps, json, KIOSK_COOKIE, readJson } from '@/server/http';
import { getRuntime, type ServerRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';

const TOKEN_RE = /^glk_[A-Za-z0-9_-]{43}$/;
const kioskCookie = (rt: ServerRuntime, value: string, maxAge: number) => ({ name: KIOSK_COOKIE, value, httpOnly: true, sameSite: 'strict' as const, secure: isHttps(rt), path: '/', maxAge });

async function deviceFor(rt: ServerRuntime, token: string | undefined): Promise<string | null> {
  if (!token || !TOKEN_RE.test(token)) return null;
  const hash = await sha256Hex(token);
  return rt.db.tx(SYSTEM, async (q) => {
    const row = (await q.query<{ id: string }>(`update gl.kiosk_devices set last_seen_at = now() where token_hash = $1 and revoked_at is null returning id`, [hash]))[0];
    return row?.id ?? null;
  });
}

/** GET /api/v1/kiosk/board — data for a paired display. Runs in the read-only `kiosk` RLS role (no user session, no photos). */
export const GET = handle(async (requestId, req: NextRequest, ctx: { params: Promise<{ action: string }> }) => {
  const { action } = await ctx.params;
  if (action !== 'board') throw notFound('endpoint');
  const rt = await getRuntime();
  const device = await deviceFor(rt, req.cookies.get(KIOSK_COOKIE)?.value);
  if (!device) throw new AppError('UNAUTHORIZED', 'This display is not paired (or was revoked)');
  await enforceRate(rt.db, `kiosk:${device}`, 30, 60);
  const board = await rt.db.tx({ userId: null, role: 'kiosk' }, async (q) => {
    const org = await loadOrg(q);
    const now = new Date();
    return kioskBoard(q, org, todayIn(org.timezone, now), now);
  });
  return json({ data: board }, { requestId });
});

export const POST = handle(async (requestId, req: NextRequest, ctx: { params: Promise<{ action: string }> }) => {
  const { action } = await ctx.params;
  const rt = await getRuntime();
  assertSameOrigin(req, rt);
  if (action === 'unpair') {
    const token = req.cookies.get(KIOSK_COOKIE)?.value;
    if (token && TOKEN_RE.test(token)) {
      const hash = await sha256Hex(token);
      await rt.db.tx(SYSTEM, (q) => q.query(`update gl.kiosk_devices set revoked_at = now() where token_hash = $1 and revoked_at is null`, [hash]).then(() => undefined));
    }
    const res = json({ data: { ok: true } }, { requestId });
    res.cookies.set(kioskCookie(rt, '', 0));
    return res;
  }
  if (action !== 'pair') throw notFound('endpoint');
  // Pairing codes are short; throttle hard per client and globally.
  await enforceRate(rt.db, `kiosk-pair:${clientKey(req, rt)}`, 10, 600);
  const parsed = z.strictObject({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/) }).safeParse(await readJson(req, 1024));
  if (!parsed.success) throw invalid('Enter the 8-character pairing code');
  const codeHash = await sha256Hex(`kiosk:${parsed.data.code}`);
  const token = randomToken('glk_');
  const tokenHash = await sha256Hex(token);
  const paired = await rt.db.tx(SYSTEM, async (q) => {
    const t = (await q.query<{ id: string; payload: { name?: string }; created_by: string | null }>(
      `update gl.auth_tokens set used_at = now() where kind = 'kiosk_pair' and token_hash = $1 and used_at is null and expires_at > now() returning id, payload, created_by`,
      [codeHash],
    ))[0];
    if (!t) return false;
    await q.query(`insert into gl.kiosk_devices (name, token_hash, created_by) values ($1, $2, $3)`, [String(t.payload.name ?? 'Display').slice(0, 80), tokenHash, t.created_by]);
    await q.query(`insert into gl.audit_log (actor_id, actor_role, action, target_type, detail, request_id) values ($1, 'system', 'kiosk.paired', 'kiosk', '{}'::jsonb, $2)`, [t.created_by, requestId]);
    return true;
  });
  if (!paired) throw new AppError('FORBIDDEN', 'The pairing code is invalid or has expired');
  const res = json({ data: { ok: true } }, { requestId });
  res.cookies.set(kioskCookie(rt, token, 180 * 86_400));
  return res;
});
