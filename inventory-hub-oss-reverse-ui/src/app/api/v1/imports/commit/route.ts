import { parse, route } from "@/server/http.ts";
import { commitImport, importCommitInput, MAX_IMPORT_BODY } from "@/server/services/imports.ts";

export const POST = route({ auth: "user", maxBody: MAX_IMPORT_BODY, largeBodyRoles: ["admin"] }, async ({ ctx, body }) =>
  commitImport(ctx, parse(importCommitInput, body)),
);
