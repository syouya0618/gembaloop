import { parse, route } from "@/server/http.ts";
import { importRequestInput, MAX_IMPORT_BODY, previewImport } from "@/server/services/imports.ts";

export const POST = route({ auth: "user", maxBody: MAX_IMPORT_BODY, largeBodyRoles: ["admin"] }, async ({ ctx, body }) =>
  previewImport(ctx, parse(importRequestInput, body)),
);
