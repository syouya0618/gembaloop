import { exportCreateInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { createExport, listExports } from "@/server/services/exports.ts";

export const GET = route({ auth: "user" }, async ({ ctx, params }) => ({
  exports: await listExports(ctx, parse(uuid, params.id)),
}));

export const POST = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  export: await createExport(ctx, parse(uuid, params.id), parse(exportCreateInput, body)),
}));
