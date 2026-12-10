/**
 * Open Factory Link v1 — executable form of `contract/open-factory-link-v1.md`.
 * Shared by the provider (our /issues, /capabilities), the consumer (Inventory Hub client),
 * the contract tests and the OpenAPI generator. Unknown extra response fields are ignored;
 * a missing / mistyped required field makes the whole response invalid.
 */
import { z } from 'zod';

export const CONTRACT_VERSION = 1;
export const BASE_PATH = '/api/v1/integrations/open-factory';
export const MAX_PAGE_SIZE = 100;

const opaqueId = z.string().min(1).max(200);
const isoUtc = z.string().refine((s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(s) && !Number.isNaN(Date.parse(s)), 'Expected ISO 8601 UTC');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const capabilitiesSchema = z.object({
  product: z.enum(['inventory-hub', 'gemba-loop']),
  contractVersion: z.number().int(),
  instanceId: z.uuid(),
  scopes: z.array(z.string()),
});
export type Capabilities = z.infer<typeof capabilitiesSchema>;

export const locationSchema = z.object({ id: opaqueId, name: z.string(), active: z.boolean() });
export type RemoteLocation = z.infer<typeof locationSchema>;

export const itemSchema = z.object({ id: opaqueId, sku: z.string(), name: z.string(), unit: z.string(), locationId: opaqueId.nullable(), active: z.boolean() });
export type RemoteItem = z.infer<typeof itemSchema>;

export const snapshotSchema = z.object({ id: opaqueId, sessionId: opaqueId, name: z.string(), exportedAt: isoUtc, closedAt: isoUtc.nullable() });
export type RemoteSnapshot = z.infer<typeof snapshotSchema>;

export const lineSchema = z.object({
  id: opaqueId,
  sku: z.string(),
  name: z.string(),
  locationLabel: z.string().nullable(),
  /** null = not counted, 0 = counted as zero. Never coerce one into the other. */
  quantity: z.number().int().min(0).nullable(),
  unit: z.string(),
  itemId: opaqueId.nullable(),
  locationId: opaqueId.nullable(),
});
export type RemoteLine = z.infer<typeof lineSchema>;

export const issueSchema = z.object({
  id: opaqueId,
  title: z.string(),
  status: z.enum(['open', 'in_progress', 'review', 'done']),
  dueDate: day.nullable(),
  updatedAt: isoUtc,
  zoneId: opaqueId.nullable(),
  locationId: opaqueId.nullable(),
  itemId: opaqueId.nullable(),
});
export type Issue = z.infer<typeof issueSchema>;

export const single = <T extends z.ZodType>(data: T) => z.object({ data });
export const list = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), page: z.number().int().min(1), pageSize: z.number().int().min(1).max(MAX_PAGE_SIZE), total: z.number().int().min(0) });

export const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string(), requestId: z.string() }) });

export const pageQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
});

export const issuesQuerySchema = pageQuerySchema
  .extend({ inventoryInstanceId: z.uuid(), locationId: opaqueId.optional(), itemId: opaqueId.optional() })
  .refine((q) => q.locationId !== undefined || q.itemId !== undefined, { message: 'locationId or itemId is required' });

/** HTTP status → contract error code. */
export const ERROR_CODES: Record<number, string> = { 400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 429: 'RATE_LIMITED', 500: 'INTERNAL', 503: 'UNAVAILABLE' };
