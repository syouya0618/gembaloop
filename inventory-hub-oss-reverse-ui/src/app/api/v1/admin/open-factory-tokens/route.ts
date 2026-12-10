import { z } from "zod";
import { parse, route } from "@/server/http.ts";
import { issueCredential, revokeCredential } from "@/server/services/open-factory.ts";
export const POST = route({ auth: "user" }, async ({ ctx, body }) => {
  const input = parse(z.strictObject({ label: z.string().trim().min(1).max(80), days: z.int().min(1).max(365).default(30) }), body);
  return issueCredential(ctx, input.label, input.days);
});
export const DELETE = route({ auth: "user" }, async ({ ctx, body }) =>
  revokeCredential(ctx, parse(z.strictObject({ id: z.uuid() }), body).id),
);
