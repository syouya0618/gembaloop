import type { NextRequest } from 'next/server';
import { notFound } from '@/core/errors';
import { isOpName, runOp } from '@/core/ops';
import { handle, json, readJson, requireSession } from '@/server/http';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/ops/{name} — the application API. Every operation (query or mutation) of the shared
 * registry is exposed here with the same validation, authorisation and audit as in the in-browser demo.
 */
export const POST = handle(async (requestId, req: NextRequest, ctx: { params: Promise<{ name: string }> }) => {
  const { name } = await ctx.params;
  if (!isOpName(name)) throw notFound('operation');
  const { rt, actor } = await requireSession(req, { csrf: true, requestId });
  const data = await runOp(rt, actor, name, await readJson(req), { requestId });
  return json({ data }, { requestId });
});
