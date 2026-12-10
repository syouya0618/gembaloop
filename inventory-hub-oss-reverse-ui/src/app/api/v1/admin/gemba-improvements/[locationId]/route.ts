import { z } from "zod";
import { inRequest } from "@/server/db/context.ts";
import { AppError } from "@/server/errors.ts";
import { getSharedImprovements } from "@/server/gemba-read.ts";
import { parse, rawRoute } from "@/server/http.ts";
import { loadMe, requireRole } from "@/server/services/common.ts";

export const dynamic = "force-dynamic";

export const GET = rawRoute({}, async ({ db, params, requestId, token }) => {
  const locationId = parse(z.uuid(), params.locationId);
  const identity = () => inRequest(db, { requestId, sessionToken: token }, async (sql) => {
    const ctx = { me: token ? await loadMe(sql) : null, sql, requestId };
    requireRole(ctx, "admin");
    const result = await sql.query<{ id: string }>(
      "SELECT ofl_instance_id AS id FROM ih.workspace WHERE EXISTS (SELECT 1 FROM ih.locations WHERE id = $1 AND is_active)", [locationId],
    );
    if (!result.rows[0]) throw new AppError(404, "not_found");
    return { instance: result.rows[0].id, user: ctx.me.id };
  });
  const before = await identity();
  const result = await getSharedImprovements(before.instance, locationId);
  const after = await identity();
  if (before.instance !== after.instance || before.user !== after.user) throw new AppError(403, "forbidden");
  return result;
});
