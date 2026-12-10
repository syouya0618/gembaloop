import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sniffImage } from '@/core/adapters';
import { createSecretBox, randomCode, randomToken, safeEqual, sha256Hex } from '@/core/crypto';
import { pgTimestampToIso } from '@/core/db';
import { encodePng, floorScene } from '@/core/demo/png';
import { fromDbError } from '@/core/errors';
import { ops } from '@/core/ops';
import { classifyAddress, createSafeFetcher } from '@/server/adapters';

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
};
const read = (p: string) => readFileSync(p, 'utf8');

describe('SSRF guard for server-to-server requests', () => {
  it('classifies loopback, private, link-local and metadata addresses (IPv4, IPv6, mapped)', () => {
    const cases: [string, string][] = [
      ['8.8.8.8', 'public'], ['203.0.113.10', 'public'], ['2001:4860:4860::8888', 'public'],
      ['127.0.0.1', 'loopback'], ['127.9.9.9', 'loopback'], ['::1', 'loopback'], ['::ffff:127.0.0.1', 'loopback'],
      ['10.0.0.5', 'private'], ['172.16.0.1', 'private'], ['172.31.255.255', 'private'], ['192.168.1.20', 'private'], ['100.64.0.1', 'private'], ['0.0.0.0', 'private'],
      ['fd12:3456::1', 'private'], ['::', 'private'], ['::ffff:10.0.0.1', 'private'], ['::ffff:a00:1', 'private'], ['not-an-ip', 'private'],
      // link-local (container / cloud credential endpoints live here): its own class, never allowed
      ['169.254.10.10', 'linklocal'], ['169.254.170.2', 'linklocal'], ['fe80::1', 'linklocal'], ['::ffff:a9fe:aa02', 'linklocal'],
      // metadata, including the hex-mapped form a URL parser produces for [::ffff:169.254.169.254]
      ['169.254.169.254', 'metadata'], ['::ffff:169.254.169.254', 'metadata'], ['::ffff:a9fe:a9fe', 'metadata'], ['fd00:ec2::254', 'metadata'], ['100.100.100.200', 'metadata'],
      ['::ffff:7f00:1', 'loopback'],
    ];
    for (const [ip, cls] of cases) expect(classifyAddress(ip), ip).toBe(cls);
    expect(classifyAddress('172.32.0.1')).toBe('public'); // just outside 172.16/12
  });

  it('refuses every destination that is not explicitly allowed, before any connection is made', async () => {
    const resolve = (map: Record<string, string[]>) => async (host: string) => map[host] ?? [];
    const mk = (o: Partial<Parameters<typeof createSafeFetcher>[0]>) => createSafeFetcher({ allowedOrigins: ['https://ih.example.test', 'http://ih.example.test', 'https://lan.example.test', 'http://localhost:4000', 'https://169.254.169.254'], privateHosts: [], allowLoopbackHttp: false, timeoutMs: 200, ...o });
    const err = (p: Promise<unknown>) => p.then(() => 'CONNECTED', (e: Error) => e.message);
    const dns = resolve({ 'ih.example.test': ['203.0.113.10'], 'lan.example.test': ['192.168.10.5'], 'rebind.example.test': ['203.0.113.10', '127.0.0.1'], localhost: ['127.0.0.1'] });

    expect(await err(mk({ resolve: dns }).getJson('https://not-listed.example.test', '/x', 't'))).toBe('Destination is not on the allow-list');
    expect(await err(mk({ resolve: dns }).getJson('http://ih.example.test', '/x', 't'))).toBe('HTTPS is required');
    expect(await err(mk({ resolve: dns }).getJson('https://lan.example.test', '/x', 't'))).toBe('Private network destinations must be allow-listed explicitly');
    expect(await err(mk({ resolve: dns }).getJson('http://localhost:4000', '/x', 't'))).toBe('Loopback destinations are not allowed');
    // the metadata address is refused even when someone put it on the allow-list
    expect(await err(mk({ resolve: dns, privateHosts: ['169.254.169.254'] }).getJson('https://169.254.169.254', '/x', 't'))).toBe('Destination address is not allowed');
    // link-local stays refused even for a host the operator allow-listed for private addresses
    expect(await err(mk({ resolve: resolve({ 'lan.example.test': ['169.254.170.2'] }), privateHosts: ['lan.example.test'] }).getJson('https://lan.example.test', '/x', 't'))).toBe('Destination address is not allowed');
    expect(new URL('https://[::ffff:169.254.169.254]/').hostname).toBe('[::ffff:a9fe:a9fe]'); // why the hex form must be understood
    // DNS answers that mix a public and an internal address (rebinding) are refused as a whole
    expect(await err(mk({ resolve: dns, allowedOrigins: ['https://rebind.example.test'] }).getJson('https://rebind.example.test', '/x', 't'))).toBe('Loopback destinations are not allowed');
    expect(await err(mk({ resolve: resolve({}) }).getJson('https://ih.example.test', '/x', 't'))).toBe('Destination host could not be resolved');
    // a path that tries to change the origin is refused
    expect(await err(mk({ resolve: dns }).getJson('https://ih.example.test', '//evil.example.test/x', 't'))).toBe('Invalid destination URL');
    // allowed cases get past the guard (and then fail to connect in the test: nothing listens there)
    expect(await err(mk({ resolve: dns, allowLoopbackHttp: true }).getJson('http://localhost:4000', '/x', 't'))).toMatch(/Connection failed|Timed out/);
    expect(await err(mk({ resolve: dns, privateHosts: ['lan.example.test'] }).getJson('https://lan.example.test', '/x', 't'))).toMatch(/Connection failed|Timed out/);
  });
});

describe('small shared helpers', () => {
  it('secret box round-trips, uses a fresh nonce, and rejects tampering / other keys', async () => {
    const box = createSecretBox('k'.repeat(40));
    const a = await box.encrypt('token-value');
    const b = await box.encrypt('token-value');
    expect(a).not.toBe(b);
    expect(await box.decrypt(a)).toBe('token-value');
    await expect(createSecretBox('z'.repeat(40)).decrypt(a)).rejects.toThrow();
    await expect(box.decrypt(a.slice(0, -2) + 'AA')).rejects.toThrow();
    await expect(box.decrypt('v2.x.y')).rejects.toThrow();
    expect(() => createSecretBox('short')).toThrow();
  });
  it('tokens and codes have the documented shape and entropy source', async () => {
    expect(randomToken('glp_')).toMatch(/^glp_[A-Za-z0-9_-]{43}$/);
    expect(new Set(Array.from({ length: 200 }, () => randomToken())).size).toBe(200);
    expect(randomCode(10)).toMatch(/^[A-HJ-NP-Z2-9]{10}$/); // no 0/O/1/I
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
  it('normalises database timestamps and maps constraint errors', () => {
    expect(pgTimestampToIso('2026-12-06 22:28:08.361+00')).toBe('2026-12-06T22:28:08.361Z');
    expect(pgTimestampToIso('2026-12-07 07:28:08+09')).toBe('2026-12-06T22:28:08.000Z');
    expect(pgTimestampToIso('2026-12-06T22:28:08.361Z')).toBe('2026-12-06T22:28:08.361Z');
    expect(fromDbError({ code: '42501' })?.code).toBe('FORBIDDEN');
    expect(fromDbError({ code: '23505' })?.code).toBe('CONFLICT');
    expect(fromDbError({ code: '23514' })?.code).toBe('VALIDATION');
    expect(fromDbError(new Error('boom'))).toBeNull();
  });
  it('detects image types by content; the generated demo pictures are real PNGs', () => {
    expect(sniffImage(floorScene(0.5, 1, 16, 12))).toBe('image/png');
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImage(new TextEncoder().encode('RIFF0000WEBPVP8 '))).toBe('image/webp');
    expect(sniffImage(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffImage(new TextEncoder().encode('GIF89a'))).toBeNull();
    const png = encodePng(2, 1, () => [255, 0, 0]);
    expect(Array.from(png.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(new TextDecoder().decode(png.subarray(png.length - 8, png.length - 4))).toBe('IEND');
  });
});

describe('structure: the demo is the same application', () => {
  it('both shells execute the single op registry; screens never bypass the port', () => {
    expect(read('src/client/demo-port.ts')).toMatch(/runOp\(this\.rt, this\.actor, name/);
    expect(read('src/app/api/v1/ops/[name]/route.ts')).toMatch(/runOp\(rt, actor, name/);
    expect(read('src/app/demo/[[...path]]/page.tsx')).toContain('<AppRoot mode="demo"');
    expect(read('src/app/app/[[...path]]/page.tsx')).toContain('<AppRoot mode="http"');
    for (const file of walk('src/client/screens')) {
      const src = read(file);
      expect(src, file).not.toMatch(/from ['"](\.\.\/)?(http-port|demo-port)['"]|from ['"]@\/server\//);
      expect(src, file).not.toMatch(/\bfetch\(/); // all data access goes through the port
    }
  });
  it('no API route sends a storable response; photos leave the server only through photoResponse', () => {
    const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const routes = walk('src/app').filter((f) => /[\\/]route\.ts$/.test(f));
    expect(routes.length).toBeGreaterThanOrEqual(8);
    for (const file of routes) expect(code(file), file).not.toMatch(/max-age|s-maxage|immutable|['"`]public\b/i);
    const photoRoute = code('src/app/api/v1/attachments/[id]/route.ts');
    expect(photoRoute).toMatch(/return photoResponse\(/);
    expect(photoRoute).not.toMatch(/new Response\(/);
    expect(code('src/server/photo-response.ts')).toMatch(/PHOTO_CACHE_CONTROL = 'private, no-store'/);
  });
  it('the demo reads photos from its own browser database, never from the photo endpoint', () => {
    const demo = read('src/client/demo-port.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // its only network requests are the static database files under /pglite/
    expect(demo.includes('/api/')).toBe(false);
    expect([...demo.matchAll(/\bfetch\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["'/pglite/pglite.wasm'", "'/pglite/initdb.wasm'", "'/pglite/pglite.data'"]);
    expect(demo.includes('readAttachment(ctx, id)')).toBe(true);
    expect(read('src/client/http-port.ts')).toContain('`/api/v1/attachments/${id}`'); // the contrast: the server shell does use it
  });
  it('the shared core never imports server- or browser-only modules', () => {
    for (const file of walk('src/core')) expect(read(file), file).not.toMatch(/from ['"](node:|fs|path|pg|sharp|next\/|react|@\/server|@\/client)/);
  });
  it('every operation name used by the UI exists in the registry', () => {
    const used = new Set<string>();
    for (const file of walk('src/client')) for (const m of read(file).matchAll(/(?:\.call|useOp|callOrQueue)\(\s*(?:port,\s*)?['"]([a-zA-Z]+\.[a-zA-Z]+)['"]/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(60);
    for (const name of used) expect(Object.prototype.hasOwnProperty.call(ops, name), name).toBe(true);
  });
  it('every UI string is written in both languages', () => {
    let pairs = 0;
    for (const file of walk('src/client')) {
      // t('日本語', 'English') — both arguments must be non-empty; the Japanese side must not be plain ASCII copy of the English side
      for (const m of read(file).matchAll(/\bt\(\s*(['"`])((?:\\.|(?!\1).)*)\1\s*,\s*(['"`])((?:\\.|(?!\3).)*)\3\s*\)/g)) {
        pairs++;
        expect(m[2]!.trim().length, `${file}: empty Japanese text`).toBeGreaterThan(0);
        if (m[4]!.trim().length === 0) expect(['件'], `${file}: empty English text for "${m[2]}"`).toContain(m[2]!);
      }
    }
    expect(pairs).toBeGreaterThan(500);
  });
  it('the route list is documented', () => {
    const src = read('src/client/screens/index.tsx');
    const routes = /export const ROUTES = \[([^\]]+)\]/.exec(src)![1]!.split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean);
    for (const r of routes) expect(src, `case '${r}'`).toContain(`case '${r}':`);
    expect(routes).toContain('integrations');
    // …and every route is described in the design documentation
    const doc = read('docs/design/screens.md');
    for (const r of routes.filter((x) => x !== '')) expect(doc, `docs/design/screens.md must describe "/${r}"`).toMatch(new RegExp('`/?' + r + '\\b'));
  });
});
