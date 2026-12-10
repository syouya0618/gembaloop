import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildOpenApi } from '@/core/contract/openapi';
import { describeOperations } from '@/core/ops/describe';

/**
 * Generated API descriptions must match the code.
 * Regenerate with `pnpm openapi` (runs this file with GL_WRITE_GENERATED=1).
 */
const FILES: [string, () => unknown][] = [
  ['contract/openapi.open-factory-link.json', buildOpenApi],
  ['docs/api/operations.json', describeOperations],
];
const write = process.env.GL_WRITE_GENERATED === '1';

describe('generated API descriptions', () => {
  for (const [path, build] of FILES) {
    it(`${path} is up to date`, () => {
      const expected = JSON.stringify(build(), null, 2) + '\n';
      if (write) {
        mkdirSync(path.split('/').slice(0, -1).join('/'), { recursive: true });
        writeFileSync(path, expected);
      }
      expect(existsSync(path), `${path} is missing — run "pnpm openapi"`).toBe(true);
      expect(readFileSync(path, 'utf8'), `${path} is stale — run "pnpm openapi"`).toBe(expected);
    });
  }

  it('describes an OpenAPI 3.1 document with every contract path', () => {
    const doc = buildOpenApi() as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths).sort()).toEqual(['/capabilities', '/issues', '/items', '/locations', '/snapshots', '/snapshots/{id}/lines']);
  });
});
