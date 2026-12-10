import { closeSessionInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { closeSession } from "@/server/services/sessions.ts";

export const POST = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  session: await closeSession(ctx, parse(uuid, params.id), parse(closeSessionInput, body)),
}));
