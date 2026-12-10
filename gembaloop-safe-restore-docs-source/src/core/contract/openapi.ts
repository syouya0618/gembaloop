import { z } from 'zod';
import { BASE_PATH, capabilitiesSchema, errorSchema, issueSchema, itemSchema, lineSchema, list, locationSchema, single, snapshotSchema } from './open-factory-link';

const schema = (s: z.ZodType): Record<string, unknown> => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(s, { unrepresentable: 'any' }) as Record<string, unknown>;
  return rest;
};

const json = (s: z.ZodType) => ({ content: { 'application/json': { schema: schema(s) } } });
const err = (description: string) => ({ description, ...json(errorSchema) });
const page = [
  { name: 'page', in: 'query', required: false, schema: { type: 'integer', minimum: 1, default: 1 } },
  { name: 'pageSize', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
];
const common = { '401': err('Missing, unknown, revoked or expired token'), '403': err('Token lacks the required scope'), '429': { ...err('Rate limited'), headers: { 'Retry-After': { schema: { type: 'integer' } } } }, '500': err('Internal error') };
const get = (summary: string, scope: string, ok: z.ZodType, extra: Record<string, unknown> = {}) => ({
  get: { summary, security: [{ bearer: [scope] }], ...extra, responses: { '200': { description: 'OK', headers: { 'Cache-Control': { schema: { type: 'string', const: 'no-store' } } }, ...json(ok) }, ...common } },
});

/**
 * OpenAPI 3.1 description of Open Factory Link v1, generated from the same zod schemas that the
 * provider routes, the consumer and the contract tests use. `gemba-loop` paths are implemented here;
 * `inventory-hub` paths are what this application consumes.
 */
export function buildOpenApi(): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Open Factory Link v1',
      version: '1.0.0',
      description: 'Read-only, server-to-server link between GembaLoop (improvements) and Inventory Hub OSS (physical counts). GET only. See contract/open-factory-link-v1.md, which is the normative text.',
      license: { name: 'MIT', identifier: 'MIT' },
    },
    servers: [{ url: BASE_PATH, description: 'Relative to the origin of the providing installation' }],
    tags: [{ name: 'gemba-loop', description: 'Provided by GembaLoop (scope improvement:read)' }, { name: 'inventory-hub', description: 'Provided by Inventory Hub OSS (scope inventory:read)' }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Opaque token (>= 256 bit) issued by the providing installation; shown once, stored hashed.' } } },
    paths: {
      '/capabilities': { ...get('Product, contract version, instance id and granted scopes (implemented by both products)', 'improvement:read', single(capabilitiesSchema)), 'x-provided-by': ['gemba-loop', 'inventory-hub'] },
      '/issues': {
        ...get('Improvements explicitly linked to an Inventory Hub location / item (GembaLoop)', 'improvement:read', list(issueSchema), {
          tags: ['gemba-loop'],
          parameters: [
            { name: 'inventoryInstanceId', in: 'query', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'locationId', in: 'query', required: false, schema: { type: 'string' }, description: 'At least one of locationId / itemId is required; both = AND.' },
            { name: 'itemId', in: 'query', required: false, schema: { type: 'string' } },
            ...page,
          ],
        }),
        'x-order': 'updatedAt desc, id asc',
      },
      '/locations': { ...get('Storage locations (Inventory Hub)', 'inventory:read', list(locationSchema), { tags: ['inventory-hub'], parameters: page }), 'x-order': 'id asc' },
      '/items': { ...get('Items (Inventory Hub)', 'inventory:read', list(itemSchema), { tags: ['inventory-hub'], parameters: page }), 'x-order': 'id asc' },
      '/snapshots': { ...get('Exported, final count snapshots (Inventory Hub)', 'inventory:read', list(snapshotSchema), { tags: ['inventory-hub'], parameters: page }), 'x-order': 'exportedAt desc, id asc' },
      '/snapshots/{id}/lines': {
        ...get('Lines of one frozen snapshot (Inventory Hub). quantity null = not counted, 0 = counted zero.', 'inventory:read', list(lineSchema), {
          tags: ['inventory-hub'],
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, ...page],
        }),
        'x-order': 'frozen snapshot order',
      },
    },
  };
}
