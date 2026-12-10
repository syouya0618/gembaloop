import { providerCapabilities } from '@/core/ops/integration';
import { provider } from '@/server/provider';

export const dynamic = 'force-dynamic';

/** GET /api/v1/integrations/open-factory/capabilities (Open Factory Link v1). Authentication is required here too. */
export const GET = provider('improvement:read', async (call) => providerCapabilities(call.org, call.auth));
