import { masterKind, reorderInput } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { reorderMaster } from "@/server/services/masters.ts";

export const POST = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  entries: await reorderMaster(ctx, parse(masterKind, params.kind), parse(reorderInput, body).ids),
}));
