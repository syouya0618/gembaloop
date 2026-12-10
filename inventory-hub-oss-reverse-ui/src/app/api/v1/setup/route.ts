import { setupInput } from "@/domain/validation.ts";
import { hashPassword } from "@/server/auth/crypto.ts";
import { getConfig } from "@/server/config.ts";
import { AppError } from "@/server/errors.ts";
import { parse, rateLimit, rawRoute, userAgent, withSessionCookie } from "@/server/http.ts";
import { signInAfterSetup } from "@/server/services/auth.ts";
import { completeSetup, getPublicInfo, seedDefaultUnits } from "@/server/services/setup.ts";

export const GET = rawRoute({}, async ({ db, requestId }) => getPublicInfo(db, requestId));

export const POST = rawRoute({}, async ({ req, db, body, requestId }) => {
  rateLimit(req, "setup", 10, 10 * 60 * 1000);
  const input = parse(setupInput, body);
  // Cheap check first: after setup, requests must not cost a password hash each.
  if (!(await getPublicInfo(db, requestId)).needsSetup) throw new AppError(410, "setup_already_done");
  const passwordHash = await hashPassword(input.password);
  const userId = await completeSetup(db, requestId, {
    setupCode: input.setupCode,
    workspaceName: input.workspaceName,
    loginId: input.loginId,
    displayName: input.displayName,
    passwordHash,
    locale: input.locale,
  });
  const token = await signInAfterSetup(db, requestId, userId, {
    userAgent: userAgent(req),
    ttlHours: getConfig().SESSION_TTL_HOURS,
  });
  await seedDefaultUnits(db, requestId, token, input.locale);
  return withSessionCookie(req, { ok: true }, token);
});
