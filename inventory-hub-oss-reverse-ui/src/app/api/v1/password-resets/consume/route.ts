import { z } from "zod";
import { passwordResetConsumeInput } from "@/domain/validation.ts";
import { parse, rateLimit, rawRoute } from "@/server/http.ts";
import { consumePasswordReset, peekPasswordReset } from "@/server/services/auth.ts";

const peekInput = z.strictObject({ token: z.string().min(20).max(100), peek: z.literal(true) });

export const POST = rawRoute({}, async ({ req, db, body, requestId }) => {
  rateLimit(req, "reset", 30, 10 * 60 * 1000);
  if (body && typeof body === "object" && "peek" in body) {
    const input = parse(peekInput, body);
    return peekPasswordReset(db, requestId, input.token);
  }
  const input = parse(passwordResetConsumeInput, body);
  await consumePasswordReset(db, requestId, input);
  return { ok: true };
});
