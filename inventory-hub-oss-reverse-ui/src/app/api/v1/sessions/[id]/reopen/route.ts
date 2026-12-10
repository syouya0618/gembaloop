import { uuid, versionOnlyInput } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { reopenSession } from "@/server/services/sessions.ts";

export const POST = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  session: await reopenSession(ctx, parse(uuid, params.id), parse(versionOnlyInput, body).expectedVersion),
}));
