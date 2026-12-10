import { z } from "zod";
import { uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { lookupCode } from "@/server/services/lines.ts";

const code = z.string().trim().min(1).max(64);

/** Barcode / SKU lookup used by the scanner. */
export const GET = route({ auth: "user" }, async ({ ctx, params, req }) =>
  lookupCode(ctx, parse(uuid, params.id), parse(code, req.nextUrl.searchParams.get("code") ?? "")),
);
