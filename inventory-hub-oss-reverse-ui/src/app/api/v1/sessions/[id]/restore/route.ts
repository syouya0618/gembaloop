import { uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { restoreSession } from "@/server/services/sessions.ts";

export const POST = route({ auth: "user" }, async ({ ctx, params }) => ({
  session: await restoreSession(ctx, parse(uuid, params.id)),
}));
