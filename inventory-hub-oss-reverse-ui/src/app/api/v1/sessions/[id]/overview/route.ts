import { uuid } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { recentLines } from "@/server/services/lines.ts";
import { getRevision, getSession, getStats } from "@/server/services/sessions.ts";

/** Everything the dashboard needs in one round trip. */
export const GET = route({ auth: "user" }, async ({ ctx, params }) => {
  const id = parse(uuid, params.id);
  return {
    session: await getSession(ctx, id),
    stats: await getStats(ctx, id),
    recent: await recentLines(ctx, id, 6),
    revision: await getRevision(ctx, id),
  };
});
