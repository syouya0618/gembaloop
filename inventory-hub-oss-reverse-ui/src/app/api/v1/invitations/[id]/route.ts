import { uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { revokeInvitation } from "@/server/services/users.ts";

export const DELETE = route({ auth: "user" }, async ({ ctx, params }) => {
  await revokeInvitation(ctx, parse(uuid, params.id));
  return { ok: true };
});
