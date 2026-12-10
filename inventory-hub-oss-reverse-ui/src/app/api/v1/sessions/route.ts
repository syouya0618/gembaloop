import { createSessionInput } from "@/domain/validation.ts";
import { parse, route } from "@/server/http.ts";
import { createSession, listSessions } from "@/server/services/sessions.ts";

export const GET = route({ auth: "user" }, async ({ ctx, req }) => ({
  sessions: await listSessions(ctx, { includeDeleted: req.nextUrl.searchParams.get("deleted") === "1" }),
}));

export const POST = route({ auth: "user" }, async ({ ctx, body }) => ({
  session: await createSession(ctx, parse(createSessionInput, body)),
}));
