import { itemUpdateInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { updateItem } from "@/server/services/masters.ts";

export const PATCH = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  item: await updateItem(ctx, parse(uuid, params.id), parse(itemUpdateInput, body)),
}));
