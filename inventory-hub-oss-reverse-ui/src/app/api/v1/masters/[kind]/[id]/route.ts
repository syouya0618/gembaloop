import { masterKind, masterUpdateInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { updateMaster } from "@/server/services/masters.ts";

export const PATCH = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  entry: await updateMaster(ctx, parse(masterKind, params.kind), parse(uuid, params.id), parse(masterUpdateInput, body)),
}));
