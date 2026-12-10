import { setQuantityInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { setQuantity } from "@/server/services/lines.ts";

export const POST = route({ auth: "user" }, async ({ ctx, params, body }) =>
  setQuantity(ctx, parse(uuid, params.id), parse(setQuantityInput, body)),
);
