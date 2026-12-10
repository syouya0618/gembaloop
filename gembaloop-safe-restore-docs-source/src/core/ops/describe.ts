import { z } from 'zod';
import { ops, type OpName } from './index';

export interface OperationDoc {
  name: string;
  kind: 'query' | 'mutation';
  roles: readonly string[];
  /** JSON Schema of the request body of `POST /api/v1/ops/{name}`. */
  input: Record<string, unknown>;
}

/** Machine-readable catalogue of the application API, generated from the op registry (never written by hand). */
export function describeOperations(): { endpoint: string; envelope: Record<string, string>; operations: OperationDoc[] } {
  const operations = (Object.keys(ops) as OpName[]).sort().map((name) => {
    const def = ops[name];
    const { $schema: _drop, ...input } = z.toJSONSchema(def.input, { unrepresentable: 'any', io: 'input' }) as Record<string, unknown>;
    return { name, kind: def.mutation ? ('mutation' as const) : ('query' as const), roles: def.roles, input };
  });
  return {
    endpoint: 'POST /api/v1/ops/{name}',
    envelope: {
      request: 'JSON body matching the operation input schema. Requires the session cookie and the X-GL-CSRF header.',
      success: '200 {"data": <result>}',
      error: '4xx/5xx {"error":{"code","message","detail","requestId"}} — codes: UNAUTHORIZED, FORBIDDEN, NOT_FOUND, VALIDATION, CONFLICT, INVALID_STATE, RATE_LIMITED, UPSTREAM, INTERNAL',
    },
    operations,
  };
}
