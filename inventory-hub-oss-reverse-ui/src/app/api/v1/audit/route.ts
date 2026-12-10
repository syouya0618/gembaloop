import { z } from "zod";
import { parse, route } from "@/server/http.ts";
import { listAudit, verifyAudit } from "@/server/services/audit-log.ts";

const query = z.object({
  before: z.string().regex(/^\d+$/).optional(),
  action: z
    .string()
    .regex(/^[a-z_.]{1,40}$/)
    .optional(),
  sessionId: z.uuid().optional(),
  verify: z.enum(["0", "1"]).default("0"),
});

export const GET = route({ auth: "user" }, async ({ ctx, req }) => {
  const q = parse(query, Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (q.verify === "1") return { verification: await verifyAudit(ctx) };
  return listAudit(ctx, { before: q.before, action: q.action, sessionId: q.sessionId, limit: 50 });
});
