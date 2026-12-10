import { uuid, versionOnlyInput } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { deleteLine } from "@/server/services/lines.ts";

export const POST = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  line: await deleteLine(ctx, parse(uuid, params.id), parse(versionOnlyInput, body).expectedVersion),
}));
