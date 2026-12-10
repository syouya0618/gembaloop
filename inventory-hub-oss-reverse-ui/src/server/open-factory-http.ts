import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { AppError } from "./errors.ts";
import { rateLimit } from "./http.ts";
import { getDb, NotConfiguredError } from "./runtime.ts";
import { BEARER, providerRead, type Resource } from "./services/open-factory.ts";

const errors: Record<number, [string, string]> = {
  400: ["BAD_REQUEST", "Invalid parameters"],
  401: ["UNAUTHORIZED", "Authentication required"],
  403: ["FORBIDDEN", "Insufficient scope"],
  404: ["NOT_FOUND", "Not found"],
  405: ["METHOD_NOT_ALLOWED", "GET required"],
  429: ["RATE_LIMITED", "Too many requests"],
  500: ["INTERNAL", "Request failed"],
  503: ["UNAVAILABLE", "Service unavailable"],
};
function failure(status: number, requestId: string) {
  const [code, message] = errors[status] ?? errors[500]!;
  const headers: Record<string, string> = { "cache-control": "no-store", "x-request-id": requestId };
  if (status === 401) headers["www-authenticate"] = "Bearer";
  if (status === 405) headers.allow = "GET";
  if (status === 429) headers["retry-after"] = "60";
  return Response.json({ error: { code, message, requestId } }, { status, headers });
}
export function rejectMethod() {
  return failure(405, randomUUID());
}
export function openFactoryGet(resource: Resource) {
  return async (req: NextRequest, context: { params: Promise<Record<string, string> | undefined> }) => {
    const requestId = randomUUID();
    try {
      rateLimit(req, "open-factory", 120, 60_000);
      const token = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token || !BEARER.test(token)) return failure(401, requestId);
      const body = await providerRead(await getDb(), token, resource, req.nextUrl.searchParams, (await context.params)?.id);
      return Response.json(body, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
    } catch (err) {
      return failure(err instanceof AppError ? err.status : err instanceof NotConfiguredError ? 503 : 500, requestId);
    }
  };
}
