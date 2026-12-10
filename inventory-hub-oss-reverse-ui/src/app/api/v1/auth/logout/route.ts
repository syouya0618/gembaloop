import { NextResponse } from "next/server";
import { clearSessionCookie, rawRoute } from "@/server/http.ts";
import { logout } from "@/server/services/auth.ts";

export const POST = rawRoute({}, async ({ db, token, requestId }) => {
  if (token) await logout(db, requestId, token);
  return clearSessionCookie(NextResponse.json({ ok: true }));
});
