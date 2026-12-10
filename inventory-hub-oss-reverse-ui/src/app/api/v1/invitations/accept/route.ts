import { z } from "zod";
import { acceptInvitationInput } from "@/domain/validation.ts";
import { getConfig } from "@/server/config.ts";
import { parse, rateLimit, rawRoute, userAgent, withSessionCookie } from "@/server/http.ts";
import { acceptInvitation, peekInvitation } from "@/server/services/auth.ts";

const peekInput = z.strictObject({ token: z.string().min(20).max(100), peek: z.literal(true) });

/** POST { token, peek: true } shows who the link is for; POST { token, displayName, password } accepts it. */
export const POST = rawRoute({}, async ({ req, db, body, requestId }) => {
  rateLimit(req, "invitation", 30, 10 * 60 * 1000);
  if (body && typeof body === "object" && "peek" in body) {
    const input = parse(peekInput, body);
    return peekInvitation(db, requestId, input.token);
  }
  const input = parse(acceptInvitationInput, body);
  const result = await acceptInvitation(db, requestId, input, {
    userAgent: userAgent(req),
    ttlHours: getConfig().SESSION_TTL_HOURS,
  });
  return withSessionCookie(req, { ok: true }, result.token);
});
