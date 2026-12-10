import { masterInput, masterKind } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { createMaster, listMaster } from "@/server/services/masters.ts";

export const GET = route({ auth: "user" }, async ({ ctx, params, req }) => ({
  entries: await listMaster(ctx, parse(masterKind, params.kind), req.nextUrl.searchParams.get("all") === "1"),
}));

export const POST = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  entry: await createMaster(ctx, parse(masterKind, params.kind), parse(masterInput, body)),
}));
