import { uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { restoreLine } from "@/server/services/lines.ts";

export const POST = route({ auth: "user" }, async ({ ctx, params }) => ({
  line: await restoreLine(ctx, parse(uuid, params.id)),
}));
