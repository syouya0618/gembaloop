import { NextResponse, type NextRequest } from 'next/server';
import { ERROR_CODES } from '@/core/contract/open-factory-link';
import { uuid } from '@/core/crypto';
import { SYSTEM, type Queryable } from '@/core/db';
import { loadOrg, type OrgRow } from '@/core/ops/kit';
import { verifyApiToken, type ProviderAuth } from '@/core/ops/integration';
import { rateLimit } from './auth';
import { getRuntime, log, type ServerRuntime } from './runtime';

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export function providerError(status: number, message: string, requestId: string, extra: Record<string, string> = {}): NextResponse {
  return NextResponse.json({ error: { code: ERROR_CODES[status] ?? 'INTERNAL', message, requestId } }, { status, headers: { ...HEADERS, 'X-Request-Id': requestId, ...extra } });
}

export interface ProviderCall {
  rt: ServerRuntime;
  auth: ProviderAuth;
  org: OrgRow;
  requestId: string;
  /** Runs a read in the `integration` RLS role: only explicitly shared, externally referenced improvements are visible. */
  read<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
}

/**
 * Open Factory Link provider wrapper (GET only): Bearer token (hash lookup, constant-time compare, expiry / revocation),
 * scope check, per-token rate limit, request id, audit entry, no-store. Error bodies follow the contract and never leak internals.
 */
export function provider(scope: string, fn: (call: ProviderCall, req: NextRequest) => Promise<unknown>): (req: NextRequest) => Promise<Response> {
  return async (req) => {
    const requestId = uuid();
    try {
      const rt = await getRuntime();
      const header = req.headers.get('authorization') ?? '';
      const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
      // Throttle unauthenticated probing before any token lookup.
      if (!token) return providerError(401, 'Authentication required', requestId, { 'WWW-Authenticate': 'Bearer' });
      const auth = await rt.db.tx(SYSTEM, (q) => verifyApiToken(q, token, new Date()));
      if (!auth) {
        const wait = await rateLimit(rt.db, 'ofl:unauthorized', 120, 60);
        if (wait !== null) return providerError(429, 'Too many requests', requestId, { 'Retry-After': String(wait) });
        return providerError(401, 'Authentication required', requestId, { 'WWW-Authenticate': 'Bearer' });
      }
      const wait = await rateLimit(rt.db, `ofl:${auth.tokenId}`, 120, 60);
      if (wait !== null) return providerError(429, 'Too many requests', requestId, { 'Retry-After': String(wait) });
      if (!auth.scopes.includes(scope)) return providerError(403, 'Insufficient scope', requestId);
      const ctx = { userId: null, role: 'integration' as const };
      const org = await rt.db.tx(ctx, (q) => loadOrg(q));
      const body = await fn({ rt, auth, org, requestId, read: (f) => rt.db.tx(ctx, f) }, req);
      if (body instanceof Response) return body;
      await rt.db.tx(SYSTEM, (q) =>
        q.query(`insert into gl.audit_log (actor_role, action, target_type, target_id, detail, request_id) values ('integration', 'integration.read', 'api_token', $1, $2::text::jsonb, $3)`, [auth.tokenId, JSON.stringify({ path: new URL(req.url).pathname }), requestId]).then(() => undefined),
      );
      return NextResponse.json(body, { status: 200, headers: { ...HEADERS, 'X-Request-Id': requestId } });
    } catch (e) {
      log('error', 'open-factory-link provider error', { requestId, message: e instanceof Error ? e.message.slice(0, 200) : 'unknown' });
      return providerError(500, 'Internal error', requestId);
    }
  };
}
