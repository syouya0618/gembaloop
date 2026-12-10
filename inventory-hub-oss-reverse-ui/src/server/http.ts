import { randomUUID } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import type { z } from "zod";
import type { Role } from "../domain/types.ts";
import { issuesToFields } from "../domain/validation.ts";
import { ConfigError, getConfig } from "./config.ts";
import { inRequest } from "./db/context.ts";
import type { Database } from "./db/types.ts";
import { AppError, toAppError } from "./errors.ts";
import { log } from "./log.ts";
import { getDb, NotConfiguredError } from "./runtime.ts";
import { audit, type Ctx, loadMe } from "./services/common.ts";

export const SESSION_COOKIE = "ih_session";

export interface RouteArgs {
  req: NextRequest;
  ctx: Ctx;
  db: Database;
  params: Record<string, string>;
  body: unknown;
  token: string | null;
}

interface RouteOptions {
  /** "user": a signed-in user is required. "anon": no session needed (login, setup…). */
  auth: "user" | "anon";
  /** Maximum JSON body size in bytes (default 64 KiB). */
  maxBody?: number;
  /**
   * Roles allowed to send a body larger than the default, checked BEFORE the body is read (the service checks roles
   * again). Lets admin-only uploads refuse workers/viewers without buffering megabytes.
   */
  largeBodyRoles?: Role[];
}

type Handler = (args: RouteArgs) => Promise<unknown>;
type NextContext = { params: Promise<Record<string, string>> };

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const DEFAULT_MAX_BODY = 64 * 1024;

export function expectedOrigin(req: NextRequest): string {
  const configured = getConfig().PUBLIC_ORIGIN;
  if (configured) return configured;
  const trustProxy = getConfig().TRUST_PROXY;
  const host = (trustProxy ? req.headers.get("x-forwarded-host") : null) ?? req.headers.get("host") ?? req.nextUrl.host;
  const proto = (trustProxy ? req.headers.get("x-forwarded-proto") : null) ?? req.nextUrl.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export function isSecureRequest(req: NextRequest): boolean {
  return expectedOrigin(req).startsWith("https://");
}

/** Cross-site request forgery protection for cookie-authenticated writes. */
function checkOrigin(req: NextRequest): void {
  const origin = req.headers.get("origin");
  if (!origin || origin !== expectedOrigin(req)) throw new AppError(403, "csrf_origin");
  const type = req.headers.get("content-type") ?? "";
  if (req.headers.get("content-length") !== "0" && !type.startsWith("application/json")) {
    throw new AppError(415, "unsupported_media_type");
  }
}

/**
 * Reads the body with a byte counter, so a chunked request without Content-Length cannot make the server buffer
 * more than maxBody bytes.
 */
export async function readBodyLimited(body: ReadableStream<Uint8Array> | null, maxBody: number): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBody) {
      await reader.cancel().catch(() => undefined);
      throw new AppError(413, "payload_too_large");
    }
    chunks.push(value);
  }
  // Like Request.text(): a leading UTF-8 byte order mark is not part of the content.
  return Buffer.concat(chunks)
    .toString("utf8")
    .replace(/^\uFEFF/, "");
}

async function readJson(req: NextRequest, maxBody: number): Promise<unknown> {
  if (!MUTATING.has(req.method)) return undefined;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBody) throw new AppError(413, "payload_too_large");
  const text = await readBodyLimited(req.body, maxBody);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(400, "invalid_json");
  }
}

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError(422, "validation", "validation", issuesToFields(result.error));
  return result.data;
}

export function jsonError(error: AppError, requestId: string): NextResponse {
  return NextResponse.json(
    { error: { code: error.code, details: error.details ?? null, requestId } },
    { status: error.status, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } },
  );
}

export function route(options: RouteOptions, handler: Handler) {
  return async (req: NextRequest, context: NextContext): Promise<Response> => {
    const requestId = randomUUID();
    const started = Date.now();
    const token = req.cookies.get(SESSION_COOKIE)?.value ?? null;
    let me: Ctx["me"] = null;
    try {
      if (MUTATING.has(req.method)) checkOrigin(req);
      const db = await getDb();
      const params = (await context.params) ?? {};
      const maxBody = options.maxBody ?? DEFAULT_MAX_BODY;
      if (options.auth === "user") {
        // Do not buffer bodies of anonymous requests: no cookie → 401 at once, and routes that accept large bodies
        // (CSV import) check the session before reading anything.
        if (!token) throw new AppError(401, "unauthenticated");
        if (maxBody > DEFAULT_MAX_BODY) {
          // Assigned to `me` so that a refusal here is audited like any other access denial (catch block below).
          me = await inRequest(db, { sessionToken: token, requestId }, (sql) => loadMe(sql));
          if (!me) throw new AppError(401, "unauthenticated");
          if (options.largeBodyRoles && !options.largeBodyRoles.includes(me.role)) throw new AppError(403, "forbidden");
        }
      }
      const body = await readJson(req, maxBody);
      const result = await inRequest(db, { sessionToken: token, requestId }, async (sql) => {
        me = token ? await loadMe(sql) : null;
        if (options.auth === "user" && !me) throw new AppError(401, "unauthenticated");
        if (me && token) {
          await sql.query("SELECT auth_touch_current(make_interval(hours => $1))", [getConfig().SESSION_TTL_HOURS]);
        }
        return handler({ req, ctx: { sql, me, requestId }, db, params, body, token });
      });
      log.debug("http.request", { requestId, method: req.method, path: req.nextUrl.pathname, ms: Date.now() - started });
      if (result instanceof Response) {
        result.headers.set("X-Request-Id", requestId);
        if (!result.headers.has("Cache-Control")) result.headers.set("Cache-Control", "no-store");
        return result;
      }
      return NextResponse.json(result ?? { ok: true }, {
        headers: { "Cache-Control": "no-store", "X-Request-Id": requestId },
      });
    } catch (error) {
      if (error instanceof NotConfiguredError) return jsonError(new AppError(503, "not_configured"), requestId);
      if (error instanceof ConfigError) {
        log.error("config.invalid", { requestId, issues: error.issues });
        return jsonError(new AppError(503, "config_invalid"), requestId);
      }
      const appError = toAppError(error);
      if (appError.status >= 500) {
        log.error("http.error", {
          requestId,
          method: req.method,
          path: req.nextUrl.pathname,
          code: appError.code,
          message: error instanceof Error ? error.message : String(error),
        });
      } else {
        log.info("http.rejected", {
          requestId,
          method: req.method,
          path: req.nextUrl.pathname,
          status: appError.status,
          code: appError.code,
        });
      }
      if (appError.status === 403 && me) await recordDenied(req, token, requestId, appError);
      return jsonError(appError, requestId);
    }
  };
}

export interface RawRouteArgs {
  req: NextRequest;
  db: Database;
  params: Record<string, string>;
  body: unknown;
  token: string | null;
  requestId: string;
}

/**
 * For authentication endpoints whose services manage their own (short) transactions,
 * e.g. password hashing must not happen while a transaction holds the database.
 */
export function rawRoute(options: { maxBody?: number }, handler: (args: RawRouteArgs) => Promise<unknown>) {
  return async (req: NextRequest, context: NextContext): Promise<Response> => {
    const requestId = randomUUID();
    const token = req.cookies.get(SESSION_COOKIE)?.value ?? null;
    try {
      if (MUTATING.has(req.method)) checkOrigin(req);
      const db = await getDb();
      const params = (await context.params) ?? {};
      const body = await readJson(req, options.maxBody ?? 16 * 1024);
      const result = await handler({ req, db, params, body, token, requestId });
      if (result instanceof Response) {
        result.headers.set("X-Request-Id", requestId);
        result.headers.set("Cache-Control", "no-store");
        return result;
      }
      return NextResponse.json(result ?? { ok: true }, {
        headers: { "Cache-Control": "no-store", "X-Request-Id": requestId },
      });
    } catch (error) {
      if (error instanceof NotConfiguredError) return jsonError(new AppError(503, "not_configured"), requestId);
      const appError = toAppError(error);
      if (appError.status >= 500) {
        log.error("http.error", {
          requestId,
          path: req.nextUrl.pathname,
          code: appError.code,
          message: error instanceof Error ? error.message : String(error),
        });
      }
      return jsonError(appError, requestId);
    }
  };
}

/** Explicit authorisation denials are audited (in a separate transaction; the request rolled back). */
async function recordDenied(req: NextRequest, token: string | null, requestId: string, error: AppError): Promise<void> {
  try {
    const db = await getDb();
    await inRequest(db, { sessionToken: token, requestId }, (sql) =>
      audit(
        { sql, me: null, requestId },
        "auth.access_denied",
        { type: "route", id: req.nextUrl.pathname.slice(0, 80) },
        {
          method: req.method,
          code: error.code,
        },
      ),
    );
  } catch (e) {
    log.warn("audit.denied_write_failed", { requestId, message: e instanceof Error ? e.message : String(e) });
  }
}

export function sessionCookie(req: NextRequest, token: string, ttlHours: number) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isSecureRequest(req),
    path: "/",
    maxAge: ttlHours * 3600,
  };
}

export function withSessionCookie(req: NextRequest, body: unknown, token: string): NextResponse {
  const response = NextResponse.json(body);
  response.cookies.set(sessionCookie(req, token, getConfig().SESSION_TTL_HOURS));
  return response;
}

export function clearSessionCookie(response: NextResponse): NextResponse {
  response.cookies.set({ name: SESSION_COOKIE, value: "", path: "/", maxAge: 0, httpOnly: true, sameSite: "lax" });
  return response;
}

/**
 * Small in-memory limiter for unauthenticated endpoints (per process; the per-login-ID lock in the database is the
 * global protection for passwords).
 *
 * - With TRUST_PROXY=true the client address is the RIGHTMOST X-Forwarded-For entry: the one appended by the
 *   reverse proxy directly in front of the app. Entries further left are supplied by the client and can be forged.
 * - Without a trusted proxy the server cannot tell clients apart. Requests are then limited per `subject`
 *   (e.g. the login ID) when given, plus one shared ceiling per endpoint that protects the CPU (password hashing).
 *   An attacker can still exhaust the shared ceiling; run behind a reverse proxy and set TRUST_PROXY for
 *   per-client limits (docs/architecture/security.md).
 */
const buckets = new Map<string, number[]>();
const MAX_BUCKETS = 5000;
const SHARED_FACTOR = 10;

export function clientAddress(req: NextRequest, trustProxy: boolean): string | null {
  if (!trustProxy) return null;
  const entries = (req.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return entries.at(-1)?.slice(0, 64) ?? null;
}

function hit(key: string, max: number, windowMs: number, now: number): void {
  const recent = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) throw new AppError(429, "too_many_attempts");
  recent.push(now);
  // Re-insert so iteration order is least-recently-used first; evict the oldest instead of clearing everything.
  buckets.delete(key);
  buckets.set(key, recent);
  for (const old of buckets.keys()) {
    if (buckets.size <= MAX_BUCKETS) break;
    buckets.delete(old);
  }
}

export function rateLimit(req: NextRequest, name: string, limit: number, windowMs: number, subject?: string): void {
  const now = Date.now();
  const client = clientAddress(req, getConfig().TRUST_PROXY);
  if (client) {
    hit(`${name}:ip:${client}`, limit, windowMs, now);
    return;
  }
  if (subject) hit(`${name}:subject:${subject.toLowerCase().slice(0, 64)}`, limit, windowMs, now);
  hit(`${name}:shared`, limit * SHARED_FACTOR, windowMs, now);
}

/** For tests only. */
export function resetRateLimits(): void {
  buckets.clear();
}

export function userAgent(req: NextRequest): string {
  return (req.headers.get("user-agent") ?? "").slice(0, 200);
}
