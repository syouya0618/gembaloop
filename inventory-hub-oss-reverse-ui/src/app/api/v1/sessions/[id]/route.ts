import { updateSessionInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { getSession, updateSession } from "@/server/services/sessions.ts";

export const GET = route({ auth: "user" }, async ({ ctx, params }) => ({
  session: await getSession(ctx, parse(uuid, params.id), { allowDeleted: ctx.me?.role === "admin" }),
}));

export const PATCH = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  session: await updateSession(ctx, parse(uuid, params.id), parse(updateSessionInput, body)),
}));
