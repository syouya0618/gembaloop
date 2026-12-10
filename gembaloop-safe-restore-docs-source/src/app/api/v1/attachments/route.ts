import type { NextRequest } from 'next/server';
import { AppError, invalid } from '@/core/errors';
import { withCtx } from '@/core/ops';
import { audit } from '@/core/ops/kit';
import { addAttachment, MAX_UPLOAD_BYTES, OWNER_TYPES, PHOTO_KINDS } from '@/core/ops/records';
import { enforceRate } from '@/server/auth';
import { handle, json, requireSession } from '@/server/http';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST multipart/form-data: ownerType, ownerId, kind, itemKey?, file. The file is type-checked, re-encoded (EXIF removed) and stored privately. */
export const POST = handle(async (requestId, req: NextRequest) => {
  const { rt, actor } = await requireSession(req, { csrf: true, requestId });
  await enforceRate(rt.db, `upload:${actor.id}`, 60, 600);
  // Multipart parsing buffers the body, so the declared length is mandatory and checked first (no unbounded chunked uploads).
  const declared = Number(req.headers.get('content-length') ?? 'NaN');
  if (!Number.isFinite(declared) || declared <= 0) throw new AppError('VALIDATION', 'Content-Length is required for uploads');
  if (declared > MAX_UPLOAD_BYTES + 64 * 1024) throw invalid('File is too large (max 10 MB)');
  const form = await req.formData().catch(() => null);
  if (!form) throw invalid('Expected multipart/form-data');
  const file = form.get('file');
  const ownerType = String(form.get('ownerType') ?? '');
  const ownerId = String(form.get('ownerId') ?? '');
  const kind = String(form.get('kind') ?? 'evidence');
  const itemKeyRaw = form.get('itemKey');
  const itemKey = typeof itemKeyRaw === 'string' && /^[a-z0-9_-]{1,40}$/.test(itemKeyRaw) ? itemKeyRaw : null;
  if (!(file instanceof File)) throw invalid('Missing file');
  if (!(OWNER_TYPES as readonly string[]).includes(ownerType) || !(PHOTO_KINDS as readonly string[]).includes(kind) || !UUID.test(ownerId)) throw invalid('Invalid attachment target');
  if (file.size > MAX_UPLOAD_BYTES) throw invalid('File is too large (max 10 MB)');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const row = await withCtx(
    rt,
    actor,
    async (ctx) => {
      const att = await addAttachment(ctx, { ownerType: ownerType as (typeof OWNER_TYPES)[number], ownerId, itemKey, kind: kind as (typeof PHOTO_KINDS)[number], bytes, mime: file.type });
      await audit(ctx, 'attachments.add', ownerType, att.id, { ownerId, kind });
      return att;
    },
    { requestId },
  );
  return json({ data: row }, { requestId, status: 201 });
});
