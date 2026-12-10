/**
 * Runtime-neutral adapters used by tests and the browser demo (and optionally by the server).
 */
import fixtures from '../../contract/fixtures.json';
import { BASE_PATH } from './contract/open-factory-link';
import { invalid } from './errors';
import type { BlobStore, ImageProcessor, NormalizedImage, RemoteFetcher, RemoteResponse } from './ops/kit';

/** Blob store backed by the `gl.blobs` table (demo, tests, BLOB_STORE=db). */
export const pgBlobStore: BlobStore = {
  transactional: true,
  async put(q, key, bytes) {
    await q.query(`insert into gl.blobs (key, bytes) values ($1, $2) on conflict (key) do update set bytes = excluded.bytes`, [key, bytes]);
  },
  async get(q, key) {
    const row = (await q.query<{ bytes: Uint8Array }>(`select bytes from gl.blobs where key = $1`, [key]))[0];
    return row ? new Uint8Array(row.bytes) : null;
  },
  async delete(q, key) {
    await q.query(`delete from gl.blobs where key = $1`, [key]);
  },
};

/** Detects the real image type from magic bytes; the declared MIME type and file name are never trusted. */
export function sniffImage(bytes: Uint8Array): NormalizedImage['mime'] | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

/**
 * Type check only (no re-encode). Used where no codec is available (unit tests).
 * The server uses sharp and the demo uses a canvas; both re-encode and therefore drop EXIF.
 */
export const sniffOnlyImages: ImageProcessor = {
  async normalize(bytes) {
    const mime = sniffImage(bytes);
    if (!mime) throw invalid('Only JPEG, PNG or WebP photos are accepted');
    return { bytes, mime, width: null, height: null };
  },
};

type FixtureList = { data: unknown[]; page: number; pageSize: number; total: number };

/** Replays the shared contract fixtures for a path. Honors paging so the consumer code path is the real one. */
export function fixtureResponse(path: string): RemoteResponse {
  const url = new URL(path, 'https://fixture.invalid');
  const rel = url.pathname.startsWith(BASE_PATH) ? url.pathname.slice(BASE_PATH.length) : url.pathname;
  const page = Number(url.searchParams.get('page') ?? '1');
  const paged = (l: FixtureList): RemoteResponse => ({ status: 200, json: page === 1 ? l : { ...l, data: [], page } });
  const inv = fixtures.inventory;
  if (rel === '/capabilities') return { status: 200, json: inv.capabilities };
  if (rel === '/locations') return paged(inv.locations);
  if (rel === '/items') return paged(inv.items);
  if (rel === '/snapshots') return paged(inv.snapshots);
  const m = /^\/snapshots\/([^/]+)\/lines$/.exec(rel);
  if (m) {
    return decodeURIComponent(m[1] as string) === inv.snapshots.data[0]?.id
      ? paged(inv.lines)
      : { status: 404, json: { error: { code: 'NOT_FOUND', message: 'Snapshot not found', requestId: 'fixture' } } };
  }
  return { status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'fixture' } } };
}

/** Mock peer for /demo: answers from the fixtures, never touches the network. */
export const fixtureFetcher: RemoteFetcher = {
  async getJson(_origin, path) {
    return fixtureResponse(path);
  },
};

export const FIXTURE_ORIGIN = 'https://inventory-hub.demo.invalid';
export { fixtures };
