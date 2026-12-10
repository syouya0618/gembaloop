import type { NextRequest } from 'next/server';
import { AppError, invalid, notFound } from '@/core/errors';
import { authState, changePassword, changePasswordInput, csrfToken, destroySession, enforceRate, login, loginInput, redeemToken, resolveSession, setup, setupInput, signup, signupInput, tokenInput } from '@/server/auth';
import { assertSameOrigin, clientKey, handle, json, readJson, requireSession, SESSION_COOKIE, sessionCookie } from '@/server/http';
import { getRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';

const UNAUTHENTICATED_ACTIONS = ['login', 'setup', 'invite', 'reset', 'signup'] as const;

function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw invalid('Invalid input', { issues: r.error.issues.slice(0, 5).map((i) => ({ path: i.path.join('.'), message: i.message })) });
  return r.data;
}

/** GET /api/v1/auth/state — what the login screens need, plus the CSRF token when a session exists. */
export const GET = handle(async (requestId, req: NextRequest, ctx: { params: Promise<{ action: string }> }) => {
  const { action } = await ctx.params;
  if (action !== 'state') throw notFound('endpoint');
  const rt = await getRuntime();
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const actor = await resolveSession(rt.db, token);
  const state = await authState(rt.db);
  return json({ data: { ...state, authenticated: Boolean(actor), csrf: actor && token ? csrfToken(rt.config.secretKey, token) : null } }, { requestId });
});

export const POST = handle(async (requestId, req: NextRequest, ctx: { params: Promise<{ action: string }> }) => {
  const { action } = await ctx.params;
  const rt = await getRuntime();
  assertSameOrigin(req, rt);
  const ip = clientKey(req, rt);
  const ua = req.headers.get('user-agent');

  if (action === 'logout') {
    await destroySession(rt.db, req.cookies.get(SESSION_COOKIE)?.value);
    const res = json({ data: { ok: true } }, { requestId, headers: { 'Clear-Site-Data': '"cache", "storage"' } });
    res.cookies.set(sessionCookie(rt, '', 0));
    return res;
  }
  if (action === 'password') {
    const { actor, token } = await requireSession(req, { csrf: true, requestId });
    await enforceRate(rt.db, `pw:${actor.id}`, 8, 600);
    await changePassword(rt.db, actor, token, parse(changePasswordInput, await readJson(req, 4096)));
    return json({ data: { ok: true } }, { requestId });
  }

  // Unauthenticated flows. Only known actions get a rate-limit bucket and a body read:
  // an arbitrary path segment must not create unlimited buckets or make the server read a body.
  if (!(UNAUTHENTICATED_ACTIONS as readonly string[]).includes(action)) throw new AppError('NOT_FOUND', 'endpoint not found');
  await enforceRate(rt.db, `auth:${action}:${ip}`, 30, 300);
  const body = await readJson(req, 4096);
  if (action === 'login') {
    const input = parse(loginInput, body);
    await enforceRate(rt.db, `login:${input.login}`, 10, 300);
    const session = await login(rt.db, input, ua);
    const res = json({ data: { user: session.actor, csrf: csrfToken(rt.config.secretKey, session.token) } }, { requestId });
    res.cookies.set(sessionCookie(rt, session.token));
    return res;
  }
  if (action === 'setup') {
    const session = await setup(rt.db, parse(setupInput, body), ua);
    const res = json({ data: { user: session.actor, csrf: csrfToken(rt.config.secretKey, session.token) } }, { requestId });
    res.cookies.set(sessionCookie(rt, session.token));
    return res;
  }
  if (action === 'invite' || action === 'reset') return json({ data: await redeemToken(rt.db, action, parse(tokenInput, body)) }, { requestId });
  if (action === 'signup') return json({ data: await signup(rt.db, parse(signupInput, body)) }, { requestId });
  throw new AppError('NOT_FOUND', 'endpoint not found');
});
