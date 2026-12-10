import { deleteSessionInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { deleteSession } from "@/server/services/sessions.ts";

export const POST = route({ auth: "user" }, async ({ ctx, params, body }) => {
  await deleteSession(ctx, parse(uuid, params.id), parse(deleteSessionInput, body));
  return { ok: true };
});
