import { duplicateReviewInput, uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { listDuplicates, reviewDuplicate } from "@/server/services/duplicates.ts";

export const GET = route({ auth: "user" }, async ({ ctx, params }) => ({
  groups: await listDuplicates(ctx, parse(uuid, params.id)),
}));

/** Marks one group as checked ("this split is intentional"). Nothing is merged or deleted. */
export const POST = route({ auth: "user" }, async ({ ctx, params, body }) => ({
  group: await reviewDuplicate(ctx, parse(uuid, params.id), parse(duplicateReviewInput, body)),
}));
