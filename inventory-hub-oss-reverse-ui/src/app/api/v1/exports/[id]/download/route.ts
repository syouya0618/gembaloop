import { z } from "zod";
import { uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { renderExport } from "@/server/services/exports.ts";

const options = z.object({
  format: z.enum(["csv", "json"]).default("csv"),
  bom: z.enum(["0", "1"]).default("1"),
  locale: z.enum(["ja", "en"]).default("ja"),
});

export const GET = route({ auth: "user" }, async ({ ctx, params, req }) => {
  const o = parse(options, Object.fromEntries(req.nextUrl.searchParams.entries()));
  const file = await renderExport(ctx, parse(uuid, params.id), { format: o.format, bom: o.bom === "1", locale: o.locale });
  return new Response(file.body, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": `attachment; filename="export.${o.format}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
});
