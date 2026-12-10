import { z } from "zod";
import { itemInput } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { createItem, listItems } from "@/server/services/masters.ts";

const query = z.object({
  q: z.string().trim().max(64).optional(),
  all: z.enum(["0", "1"]).default("0"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(200).default(50),
});

export const GET = route({ auth: "user" }, async ({ ctx, req }) => {
  const q = parse(query, Object.fromEntries(req.nextUrl.searchParams.entries()));
  return listItems(ctx, { q: q.q, includeInactive: q.all === "1", page: q.page, pageSize: q.pageSize });
});

export const POST = route({ auth: "user" }, async ({ ctx, body }) => ({ item: await createItem(ctx, parse(itemInput, body)) }));
