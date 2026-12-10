import { updateLineInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { getLine, updateLine } from "@/server/services/lines.ts";

export const GET = route({ auth: "user" }, async ({ ctx, params }) => ({ line: await getLine(ctx, parse(uuid, params.id)) }));

export const PATCH = route({ auth: "user" }, async ({ ctx, params, body }) =>
  updateLine(ctx, parse(uuid, params.id), parse(updateLineInput, body)),
);
