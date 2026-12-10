import { loginInput } from "@/domain/validation.ts";
import { getConfig } from "@/server/config.ts";
import { parse, rateLimit, rawRoute, userAgent, withSessionCookie } from "@/server/http.ts";
import { login } from "@/server/services/auth.ts";

export const POST = rawRoute({}, async ({ req, db, body, requestId }) => {
  const input = parse(loginInput, body);
  // Per login ID (or per client behind a trusted proxy), plus a shared ceiling that protects password hashing.
  rateLimit(req, "login", 30, 10 * 60 * 1000, input.loginId);
  const result = await login(db, requestId, input, { userAgent: userAgent(req), ttlHours: getConfig().SESSION_TTL_HOURS });
  return withSessionCookie(req, { ok: true }, result.token);
});
