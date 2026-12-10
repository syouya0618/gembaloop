import { NextResponse, type NextRequest } from 'next/server';
import { uuid } from '@/core/crypto';
import type { Actor } from '@/core/domain/rules';
import { AppError, isAppError } from '@/core/errors';
import { csrfMatches, enforceRate, resolveSession, SESSION_TTL_DAYS } from './auth';
import { getRuntime, log, type ServerRuntime } from './runtime';

export const SESSION_COOKIE = 'gl_session';
export const KIOSK_COOKIE = 'gl_kiosk';
export const CSRF_HEADER = 'x-gl-csrf';

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export function json(data: unknown, init: { status?: number; requestId?: string; headers?: Record<string, string> } = {}): NextResponse {
  return NextResponse.json(data, { status: init.status ?? 200, headers: { ...NO_STORE, ...(init.requestId ? { 'X-Request-Id': init.requestId } : {}), ...init.headers } });
}

/** Maps any error to a JSON response. Unknown errors are logged (without request bodies or secrets) and returned as a generic 500. */
export function errorResponse(e: unknown, requestId: string): NextResponse {
  if (isAppError(e)) {
    const headers: Record<string, string> = {};
    const retry = e.detail?.retryAfter;
    if (e.code === 'RATE_LIMITED' && typeof retry === 'number') headers['Retry-After'] = String(retry);
    return json({ error: { code: e.code, message: e.message, detail: e.detail ?? null, requestId } }, { status: e.status, requestId, headers });
  }
  const err = e as { name?: string; message?: string; code?: string };
  log('error', 'unhandled request error', { requestId, name: err?.name ?? 'Error', code: err?.code ?? null, message: typeof err?.message === 'string' ? err.message.slice(0, 300) : null });
  return json({ error: { code: 'INTERNAL', message: 'Unexpected server error', detail: null, requestId } }, { status: 500, requestId });
}

export const isHttps = (rt: ServerRuntime): boolean => rt.config.publicOrigin.startsWith('https://');

export function sessionCookie(rt: ServerRuntime, value: string, maxAgeSeconds = SESSION_TTL_DAYS * 86_400) {
  return { name: SESSION_COOKIE, value, httpOnly: true, sameSite: 'lax' as const, secure: isHttps(rt), path: '/', maxAge: maxAgeSeconds };
}

/**
 * Rate-limit key for unauthenticated endpoints. X-Forwarded-For is only believed behind a proxy the operator declared,
 * and then only its LAST entry: that is the address our own proxy saw and appended. Everything to the left of it was
 * supplied by the client and could be forged to dodge per-client limits.
 */
export function clientKey(req: NextRequest, rt: ServerRuntime): string {
  if (rt.config.GL_TRUST_PROXY) {
    const hops = (req.headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const last = hops[hops.length - 1];
    if (last) return last.slice(0, 64);
  }
  return 'direct';
}

/**
 * CSRF layer 1: a state-changing browser request must come from our own origin.
 * (Layer 2 is the per-session token header; cookies are also SameSite=Lax.)
 */
export function assertSameOrigin(req: NextRequest, rt: ServerRuntime): void {
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') throw new AppError('FORBIDDEN', 'Cross-site request blocked');
  const origin = req.headers.get('origin');
  if (!origin) return; // non-browser client: it cannot carry a victim's cookies, and the CSRF header is still required
  const host = req.headers.get('x-forwarded-host') && rt.config.GL_TRUST_PROXY ? req.headers.get('x-forwarded-host') : req.headers.get('host');
  const allowed = new Set([rt.config.publicOrigin, new URL(req.url).origin, `http://${host}`, `https://${host}`]);
  if (!allowed.has(origin)) throw new AppError('FORBIDDEN', 'Cross-origin request blocked');
}

export interface Authed {
  rt: ServerRuntime;
  actor: Actor;
  token: string;
  requestId: string;
}

/** Authenticates the session cookie; for anything that is not a plain GET it also enforces origin + CSRF token. */
export async function requireSession(req: NextRequest, opts: { csrf: boolean; requestId?: string }): Promise<Authed> {
  const rt = await getRuntime();
  const requestId = opts.requestId ?? uuid();
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const actor = await resolveSession(rt.db, token);
  if (!actor || !token) throw new AppError('UNAUTHORIZED', 'Authentication required');
  if (opts.csrf) {
    assertSameOrigin(req, rt);
    if (!csrfMatches(rt.config.secretKey, token, req.headers.get(CSRF_HEADER))) throw new AppError('FORBIDDEN', 'Missing or invalid CSRF token');
  }
  await enforceRate(rt.db, `user:${actor.id}`, 900, 60);
  return { rt, actor, token, requestId };
}

/**
 * Reads a JSON body with a hard size cap (default 1 MiB). The cap is enforced while streaming:
 * a declared Content-Length is only a fast path, a chunked body is cut off as soon as it exceeds the limit
 * (it is never buffered whole first).
 */
export async function readJson(req: NextRequest, maxBytes = 1_048_576): Promise<unknown> {
  const tooLarge = () => new AppError('VALIDATION', 'Request body is too large');
  if (Number(req.headers.get('content-length') ?? '0') > maxBytes) throw tooLarge();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  const text = new TextDecoder().decode(all);
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError('VALIDATION', 'Request body is not valid JSON');
  }
}

/** Wraps a handler so every failure becomes a well-formed JSON error with a request id. */
export function handle<A extends unknown[]>(fn: (requestId: string, ...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    const requestId = uuid();
    try {
      return await fn(requestId, ...args);
    } catch (e) {
      return errorResponse(e, requestId);
    }
  };
}
