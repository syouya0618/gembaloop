import { peerFromEnv } from "@/server/gemba-read.ts";
import { route } from "@/server/http.ts";
import { requireRole } from "@/server/services/common.ts";

export const dynamic = "force-dynamic";

/** The enabled bit is the only configuration detail exposed to a signed-in administrator. */
export const GET = route({ auth: "user" }, async ({ ctx }) => {
  requireRole(ctx, "admin");
  return { enabled: peerFromEnv(process.env) !== null };
});
