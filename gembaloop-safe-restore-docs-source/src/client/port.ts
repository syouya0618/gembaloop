import type { BackupFile, RestoreReport } from '@/core/backup';
import type { Role } from '@/core/domain/rules';
import type { OpInput, OpName, OpOutput } from '@/core/ops';
import type { AttachmentRow } from '@/core/ops/records';

export interface UploadInput {
  ownerType: 'inspection' | 'improvement' | 'map';
  ownerId: string;
  kind: 'evidence' | 'before' | 'after' | 'background';
  itemKey?: string | null;
  file: Blob;
}

export interface DemoControls {
  personas: { key: string; name: string; role: Role }[];
  current: string;
  switchPersona(key: string): void;
  /** Deletes the in-browser database and reloads the sample data. */
  reset(): Promise<void>;
}

/**
 * The UI talks to exactly this interface. Two implementations exist:
 *  - HttpPort: the real server API (`/api/v1/...`)
 *  - DemoPort: the same operations executed in the browser against an in-browser database
 * Screens never know which one they are using, which is how the demo stays equivalent to production.
 */
export interface Port {
  readonly kind: 'http' | 'demo';
  /** URL prefix of the app shell: `/app` or `/demo`. */
  readonly base: string;
  call<N extends OpName>(name: N, input?: OpInput<N>): Promise<OpOutput<N>>;
  upload(input: UploadInput): Promise<AttachmentRow>;
  /** A URL usable in <img src>. May be an object URL; callers go through the `Photo` component, which caches it. */
  photoUrl(id: string): Promise<string>;
  backupExport(): Promise<BackupFile>;
  backupRestore(data: unknown, opts: { dryRun: boolean }): Promise<RestoreReport>;
  logout(): Promise<void>;
  changePassword?(current: string, next: string): Promise<void>;
  demo?: DemoControls;
}

export type { OpInput, OpName, OpOutput };
