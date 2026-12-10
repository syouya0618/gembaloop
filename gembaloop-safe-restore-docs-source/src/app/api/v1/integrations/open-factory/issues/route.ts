import { issuesQuerySchema } from '@/core/contract/open-factory-link';
import { providerIssues } from '@/core/ops/integration';
import { provider, providerError } from '@/server/provider';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/integrations/open-factory/issues?inventoryInstanceId=UUID&locationId=…&itemId=…&page=1&pageSize=50
 * Read-only. Returns only improvements that carry an explicit reference to the given instance and whose short title is shared.
 */
export const GET = provider('improvement:read', async (call, req) => {
  const raw = Object.fromEntries(new URL(req.url).searchParams.entries());
  const parsed = issuesQuerySchema.safeParse(raw);
  if (!parsed.success) return providerError(400, parsed.error.issues[0]?.message ?? 'Invalid parameters', call.requestId);
  if (parsed.data.inventoryInstanceId !== call.auth.inventoryInstanceId) return providerError(403, 'Token is not valid for this Inventory Hub installation', call.requestId);
  return call.read((q) => providerIssues(q, { ...parsed.data, inventoryInstanceId: call.auth.inventoryInstanceId }));
});
