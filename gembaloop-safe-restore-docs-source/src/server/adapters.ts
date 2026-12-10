import { lookup } from 'node:dns/promises';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { dirname, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { sniffImage } from '@/core/adapters';
import { invalid } from '@/core/errors';
import type { BlobStore, ImageProcessor, RemoteFetcher } from '@/core/ops/kit';

// ------------------------------------------------------------------ private file storage
/** Photos live on a private volume and are only ever served through the authenticated download route. */
export function fsBlobStore(rootDir: string): BlobStore {
  const root = resolve(rootDir);
  const pathFor = (key: string): string => {
    if (!/^[a-z]+\/[0-9a-f-]{36}$/.test(key)) throw new Error('Invalid storage key');
    const p = resolve(root, key);
    if (!p.startsWith(root + sep)) throw new Error('Invalid storage key');
    return p;
  };
  return {
    transactional: false,
    async put(_q, key, bytes) {
      const p = pathFor(key);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, bytes, { mode: 0o600 });
    },
    async get(_q, key) {
      try {
        return new Uint8Array(await readFile(pathFor(key)));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
      }
    },
    async delete(_q, key) {
      await rm(pathFor(key), { force: true });
    },
  };
}

// ------------------------------------------------------------------ images
const MAX_EDGE = 2000;

/**
 * Verifies the real type from magic bytes, decodes with a pixel limit, applies the EXIF orientation and
 * re-encodes. sharp drops all metadata (EXIF, GPS, ICC comments) unless asked to keep it — we never ask.
 */
export const sharpImages: ImageProcessor = {
  async normalize(bytes) {
    const kind = sniffImage(bytes);
    if (!kind) throw invalid('Only JPEG, PNG or WebP photos are accepted');
    try {
      const img = sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' }).rotate().resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true });
      const out = kind === 'image/png' ? await img.png({ compressionLevel: 8 }).toBuffer({ resolveWithObject: true }) : await img.jpeg({ quality: 82, mozjpeg: false }).toBuffer({ resolveWithObject: true });
      return { bytes: new Uint8Array(out.data), mime: kind === 'image/png' ? 'image/png' : 'image/jpeg', width: out.info.width, height: out.info.height };
    } catch {
      throw invalid('The image could not be read');
    }
  },
};

// ------------------------------------------------------------------ SSRF-safe server-to-server fetch
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 1_048_576;

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((n, p) => (n << 8) + Number(p), 0) >>> 0;
}
const inV4 = (ip: string, cidr: string): boolean => {
  const [base, bits] = cidr.split('/') as [string, string];
  const mask = bits === '0' ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
};

export type AddressClass = 'public' | 'loopback' | 'private' | 'linklocal' | 'metadata';

/**
 * Classifies an IP literal. IPv4-mapped IPv6 is unwrapped first — in dotted form (`::ffff:169.254.169.254`)
 * and in the hex form a URL parser normalises to (`::ffff:a9fe:a9fe`) — so neither can slip through.
 * Link-local ranges (where cloud metadata services live) are their own class: never allowed, even for allow-listed hosts.
 */
export function classifyAddress(address: string): AddressClass {
  let ip = address.toLowerCase();
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (dotted) ip = dotted[1] as string;
  else if (hex) {
    const hi = parseInt(hex[1] as string, 16);
    const lo = parseInt(hex[2] as string, 16);
    ip = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  if (isIP(ip) === 4) {
    if (inV4(ip, '169.254.169.254/32') || inV4(ip, '100.100.100.200/32')) return 'metadata';
    if (inV4(ip, '169.254.0.0/16')) return 'linklocal';
    if (inV4(ip, '127.0.0.0/8')) return 'loopback';
    for (const c of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '172.16.0.0/12', '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4']) if (inV4(ip, c)) return 'private';
    return 'public';
  }
  if (isIP(ip) === 6) {
    if (ip === '::1') return 'loopback';
    if (ip === 'fd00:ec2::254') return 'metadata';
    if (/^fe[89ab]/.test(ip)) return 'linklocal';
    if (ip === '::' || /^f[cd]/.test(ip) || /^ff/.test(ip) || ip.startsWith('64:ff9b:') || ip.startsWith('2002:') || ip.startsWith('::ffff:')) return 'private';
    return 'public';
  }
  return 'private';
}

export interface SafeFetchOptions {
  allowedOrigins: string[];
  /** Host names that may resolve to private (LAN) addresses. */
  privateHosts: string[];
  allowLoopbackHttp: boolean;
  timeoutMs?: number;
  /** Test seam: resolver returning all addresses for a host. */
  resolve?: (host: string) => Promise<string[]>;
}

/**
 * Server-to-server GET for Open Factory Link.
 * - destination must be an origin from the server-side allow-list (never free user input)
 * - https only (http only to loopback in the development profile)
 * - every resolved address is classified; private ranges need an explicit host allow-list entry, metadata addresses are always refused
 * - the request is pinned to the address that was checked (no second DNS lookup → no rebinding window)
 * - no redirects, no proxy, 5 s timeout, 1 MiB response cap, JSON only
 * Error messages never contain the token or internal addresses.
 */
export function createSafeFetcher(opts: SafeFetchOptions): RemoteFetcher {
  const resolveHost = opts.resolve ?? (async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address));
  return {
    async getJson(origin, path, token) {
      if (!opts.allowedOrigins.includes(origin)) throw new Error('Destination is not on the allow-list');
      const url = new URL(path, origin);
      if (url.origin !== origin || url.username || url.password || url.hash) throw new Error('Invalid destination URL');
      const host = url.hostname.replace(/^\[|\]$/g, '');
      const addresses = isIP(host) ? [host] : await resolveHost(host).catch(() => [] as string[]);
      if (addresses.length === 0) throw new Error('Destination host could not be resolved');
      for (const a of addresses) {
        const cls = classifyAddress(a);
        if (cls === 'metadata' || cls === 'linklocal') throw new Error('Destination address is not allowed');
        if (cls === 'loopback' && !(opts.allowLoopbackHttp || opts.privateHosts.includes(host))) throw new Error('Loopback destinations are not allowed');
        if (cls === 'private' && !opts.privateHosts.includes(host)) throw new Error('Private network destinations must be allow-listed explicitly');
      }
      const pinned = addresses[0] as string;
      if (url.protocol === 'http:') {
        if (!(opts.allowLoopbackHttp && addresses.every((a) => classifyAddress(a) === 'loopback'))) throw new Error('HTTPS is required');
      } else if (url.protocol !== 'https:') throw new Error('Unsupported protocol');

      const mod = url.protocol === 'https:' ? https : http;
      return new Promise((resolvePromise, reject) => {
        const req = mod.request(
          url,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'gemba-loop-open-factory-link/1' },
            timeout: opts.timeoutMs ?? TIMEOUT_MS,
            agent: false,
            // Return only the vetted address, including when Node asks for the
            // all-addresses shape for automatic IP family selection.
            lookup: (_host, options, callback) => {
              const family = isIP(pinned);
              if (options.all) callback(null, [{ address: pinned, family }]);
              else callback(null, pinned, family);
            },
          },
          (res) => {
            const status = res.statusCode ?? 0;
            // Redirects are never followed: a 3xx is reported as an upstream failure.
            if (status >= 300 && status < 400) {
              res.resume();
              return reject(new Error('Redirects are not followed'));
            }
            const chunks: Buffer[] = [];
            let size = 0;
            res.on('data', (c: Buffer) => {
              size += c.length;
              if (size > MAX_BYTES) {
                req.destroy();
                reject(new Error('Response too large'));
              } else chunks.push(c);
            });
            res.on('end', () => {
              const retry = Number(res.headers['retry-after']);
              let json: unknown = null;
              try {
                json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              } catch {
                if (status === 200) return reject(new Error('Response is not JSON'));
              }
              resolvePromise({ status, json, retryAfterSeconds: Number.isFinite(retry) && retry > 0 ? Math.min(retry, 3600) : undefined });
            });
            res.on('error', () => reject(new Error('Connection failed')));
          },
        );
        req.on('timeout', () => {
          req.destroy();
          reject(new Error('Timed out'));
        });
        req.on('error', () => reject(new Error('Connection failed')));
        req.end();
      });
    },
  };
}
