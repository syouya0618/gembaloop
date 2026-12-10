import { createLineInput, lineQueryInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { createLine, listDeletedLines, listLines } from "@/server/services/lines.ts";

export const GET = route({ auth: "user" }, async ({ ctx, params, req }) => {
  const id = parse(uuid, params.id);
  const search = Object.fromEntries(req.nextUrl.searchParams.entries());
  if (search.deleted === "1") return { items: await listDeletedLines(ctx, id) };
  return listLines(ctx, id, parse(lineQueryInput, search));
});

export const POST = route({ auth: "user" }, async ({ ctx, params, body }) =>
  createLine(ctx, parse(uuid, params.id), parse(createLineInput, body)),
);
