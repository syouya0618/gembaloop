import { PGlite } from '@electric-sql/pglite';
import { FIXTURE_ORIGIN, fixtureFetcher, pgBlobStore, sniffImage } from '@/core/adapters';
import { exportBackup, restoreBackup, type BackupFile, type RestoreReport } from '@/core/backup';
import { createSecretBox } from '@/core/crypto';
import { SYSTEM } from '@/core/db';
import { todayIn } from '@/core/domain/dates';
import type { Actor, Role } from '@/core/domain/rules';
import { AppError, forbidden, invalid } from '@/core/errors';
import { runOp, withCtx, type Runtime } from '@/core/ops';
import { loadOrg, type Env, type ImageProcessor } from '@/core/ops/kit';
import { addAttachment, readAttachment, type AttachmentRow } from '@/core/ops/records';
import { reconcileAll } from '@/core/ops/schedule';
import { createPgliteDb, PGLITE_PARSERS } from '@/core/pglite-db';
import { seedDemo } from '@/core/seed';
import type { DemoControls, OpInput, OpName, OpOutput, Port, UploadInput } from './port';

const DB_NAME = 'gemba-loop-demo';
const PERSONA_KEY = 'gl.demo.persona';

/** Browser image pipeline: real type check, bounded size, canvas re-encode (which drops EXIF / GPS data). */
const canvasImages: ImageProcessor = {
  async normalize(bytes) {
    const kind = sniffImage(bytes);
    if (!kind) throw invalid('Only JPEG, PNG or WebP photos are accepted');
    try {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: kind }));
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const mime = kind === 'image/png' ? 'image/png' : 'image/jpeg';
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.82));
      if (!blob) throw new Error('encode failed');
      return { bytes: new Uint8Array(await blob.arrayBuffer()), mime, width: canvas.width, height: canvas.height };
    } catch {
      throw invalid('The image could not be read');
    }
  },
};

async function openDatabase(): Promise<PGlite> {
  // Same-origin assets copied from the npm package at install time: the demo never contacts a CDN.
  const [pgliteWasmModule, initdbWasmModule, fsBundle] = await Promise.all([
    WebAssembly.compileStreaming(fetch('/pglite/pglite.wasm')),
    WebAssembly.compileStreaming(fetch('/pglite/initdb.wasm')),
    fetch('/pglite/pglite.data').then((r) => r.blob()),
  ]);
  return PGlite.create({ dataDir: `idb://${DB_NAME}`, relaxedDurability: true, parsers: PGLITE_PARSERS, pgliteWasmModule, initdbWasmModule, fsBundle });
}

/** One tab at a time: two tabs writing the same IndexedDB-backed database would corrupt it. */
async function acquireTabLock(): Promise<boolean> {
  if (!('locks' in navigator)) return true;
  return new Promise((resolve) => {
    void navigator.locks.request(`${DB_NAME}-tab`, { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise<void>(() => undefined) : undefined;
    });
  });
}

export class DemoPort implements Port {
  readonly kind = 'demo' as const;
  readonly base = '/demo';
  readonly demo: DemoControls;
  private actor: Actor;
  private readonly urls = new Map<string, string>();

  private constructor(private readonly rt: Runtime, private readonly pg: PGlite, private readonly people: (Actor & { key: string })[], onChange: () => void) {
    const saved = localStorage.getItem(PERSONA_KEY);
    this.actor = people.find((p) => p.id === saved) ?? people.find((p) => p.role === 'admin') ?? (people[0] as Actor);
    const current = () => this.actor.id;
    this.demo = {
      personas: people.map((p) => ({ key: p.id, name: p.name, role: p.role })),
      get current() {
        return current();
      },
      switchPersona: (key: string) => {
        const next = people.find((p) => p.id === key);
        if (!next) return;
        this.actor = next;
        localStorage.setItem(PERSONA_KEY, key);
        onChange();
      },
      reset: () => this.reset(),
    };
  }

  /** Boots the in-browser database, loads the sample data on first use and rolls schedules forward to today. */
  static async create(onChange: () => void): Promise<DemoPort> {
    if (!(await acquireTabLock())) throw new AppError('INVALID_STATE', 'The demo is already open in another tab', { reason: 'demo_other_tab' });
    const pg = await openDatabase();
    const db = await createPgliteDb(pg);
    const env: Env = {
      mode: 'demo',
      blobs: pgBlobStore,
      images: canvasImages,
      fetcher: fixtureFetcher,
      // Not a secret: the demo has no server and no real credentials. It only keeps the code path identical.
      secrets: createSecretBox('demo-only-key-material-not-a-secret-000000'),
      allowedOrigins: [FIXTURE_ORIGIN],
      publicOrigin: window.location.origin,
    };
    const rt: Runtime = { db, env };
    const hasUsers = await db.tx(SYSTEM, async (q) => (await q.query(`select 1 from gl.users limit 1`)).length > 0);
    if (!hasUsers) await seedDemo(rt, { withIntegration: true });
    const people = await db.tx(SYSTEM, async (q) => {
      const org = await loadOrg(q);
      await reconcileAll(q, org, todayIn(org.timezone));
      return q.query<{ id: string; name: string; role: Role }>(`select id, name, role from gl.users where status = 'active' order by case role when 'admin' then 0 when 'leader' then 1 when 'worker' then 2 else 3 end, name`);
    });
    return new DemoPort(rt, pg, people.map((p) => ({ ...p, key: p.id })), onChange);
  }

  call<N extends OpName>(name: N, input?: OpInput<N>): Promise<OpOutput<N>> {
    return runOp(this.rt, this.actor, name, input ?? {});
  }

  async upload(input: UploadInput): Promise<AttachmentRow> {
    const bytes = new Uint8Array(await input.file.arrayBuffer());
    return withCtx(this.rt, this.actor, (ctx) => addAttachment(ctx, { ownerType: input.ownerType, ownerId: input.ownerId, itemKey: input.itemKey ?? null, kind: input.kind, bytes, mime: input.file.type }));
  }

  async photoUrl(id: string): Promise<string> {
    const hit = this.urls.get(id);
    if (hit) return hit;
    const { bytes, mime } = await withCtx(this.rt, this.actor, (ctx) => readAttachment(ctx, id));
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
    this.urls.set(id, url);
    return url;
  }

  private assertAdmin(): void {
    if (this.actor.role !== 'admin') throw forbidden('Only an administrator can back up or restore');
  }

  async backupExport(): Promise<BackupFile> {
    this.assertAdmin();
    return exportBackup(this.rt.db, this.rt.env);
  }

  async backupRestore(data: unknown, opts: { dryRun: boolean }): Promise<RestoreReport> {
    this.assertAdmin();
    return restoreBackup(this.rt.db, this.rt.env, data, opts);
  }

  async logout(): Promise<void> {
    // The demo has no accounts; "sign out" simply leaves the demo.
  }

  private async reset(): Promise<void> {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    await this.pg.close().catch(() => undefined);
    const names = 'databases' in indexedDB ? (await indexedDB.databases()).map((d) => d.name ?? '') : [];
    for (const name of new Set([...names.filter((n) => n.includes(DB_NAME)), `/pglite/${DB_NAME}`])) {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    }
    for (const key of Object.keys(localStorage)) if (key.startsWith('gl.demo.') || key.startsWith('gl.draft.')) localStorage.removeItem(key);
    window.location.assign('/demo');
  }
}
