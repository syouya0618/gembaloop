import { uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { getRevision } from "@/server/services/sessions.ts";

/** Cheap polling endpoint: clients refetch lists only when this number changes. */
export const GET = route({ auth: "user" }, async ({ ctx, params }) => ({
  revision: await getRevision(ctx, parse(uuid, params.id)),
}));
