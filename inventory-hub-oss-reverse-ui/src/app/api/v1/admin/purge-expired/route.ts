import { z } from "zod";
import { parse, route } from "@/server/http.ts";
import { purgeExpired } from "@/server/services/sessions.ts";

const input = z.strictObject({ dryRun: z.boolean() });

/** Physically removes soft-deleted sessions older than the retention period (dry run first). */
export const POST = route({ auth: "user" }, async ({ ctx, body }) => ({
  sessions: await purgeExpired(ctx, parse(input, body).dryRun),
}));
