import type { NextRequest } from 'next/server';
import { notFound } from '@/core/errors';
import { withCtx } from '@/core/ops';
import { readAttachment } from '@/core/ops/records';
import { handle, requireSession } from '@/server/http';
import { photoResponse } from '@/server/photo-response';

export const dynamic = 'force-dynamic';

/**
 * GET — private photo download. Requires a session; row-level security decides whether the zone is visible to the caller.
 * The image is never cacheable (`private, no-store`), and every failure is a `no-store` JSON error.
 */
export const GET = handle(async (requestId, req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('photo');
  const { rt, actor } = await requireSession(req, { csrf: false, requestId });
  const { bytes, mime } = await withCtx(rt, actor, (c) => readAttachment(c, id), { requestId });
  return photoResponse(bytes, mime, requestId);
});
