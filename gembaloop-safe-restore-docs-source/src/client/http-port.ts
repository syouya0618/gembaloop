import type { BackupFile, RestoreReport } from '@/core/backup';
import { AppError, type ErrorCode } from '@/core/errors';
import type { AttachmentRow } from '@/core/ops/records';
import type { OpInput, OpName, OpOutput, Port, UploadInput } from './port';

const CSRF_HEADER = 'x-gl-csrf';

interface ErrorBody {
  error?: { code?: string; message?: string; detail?: Record<string, unknown> | null };
}

async function toError(res: Response): Promise<AppError> {
  const body = (await res.json().catch(() => ({}))) as ErrorBody;
  const code = (body.error?.code ?? (res.status === 401 ? 'UNAUTHORIZED' : 'INTERNAL')) as ErrorCode;
  return new AppError(code, body.error?.message ?? `Request failed (${res.status})`, body.error?.detail ?? undefined);
}

/** Port backed by the server API. Sends the per-session CSRF token on every call and never stores credentials itself. */
export class HttpPort implements Port {
  readonly kind = 'http' as const;
  readonly base = '/app';
  private csrf: string | null = null;
  private csrfLoading: Promise<string | null> | null = null;

  constructor(private readonly onUnauthorized: () => void) {}

  private async token(force = false): Promise<string | null> {
    if (this.csrf && !force) return this.csrf;
    this.csrfLoading ??= fetch('/api/v1/auth/state', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (r) => ((await r.json()) as { data?: { csrf?: string | null } }).data?.csrf ?? null)
      .catch(() => null)
      .finally(() => (this.csrfLoading = null));
    this.csrf = await this.csrfLoading;
    return this.csrf;
  }

  private async send(url: string, init: RequestInit, retried = false): Promise<Response> {
    const csrf = await this.token();
    let res: Response;
    try {
      res = await fetch(url, { ...init, credentials: 'same-origin', cache: 'no-store', headers: { ...(init.headers as Record<string, string>), ...(csrf ? { [CSRF_HEADER]: csrf } : {}) } });
    } catch {
      // No response at all: the request may or may not have reached the server. Callers of queueable ops retry idempotently.
      throw new AppError('OFFLINE', 'The server could not be reached');
    }
    if (res.status === 401) {
      this.onUnauthorized();
      throw await toError(res);
    }
    if (res.status === 403 && !retried) {
      // The CSRF token is bound to the session; refresh once in case the session was renewed in another tab.
      const body = (await res.clone().json().catch(() => ({}))) as ErrorBody;
      if (body.error?.message?.includes('CSRF')) {
        await this.token(true);
        return this.send(url, init, true);
      }
    }
    if (!res.ok) throw await toError(res);
    return res;
  }

  async call<N extends OpName>(name: N, input?: OpInput<N>): Promise<OpOutput<N>> {
    const res = await this.send(`/api/v1/ops/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input ?? {}) });
    return ((await res.json()) as { data: OpOutput<N> }).data;
  }

  async upload(input: UploadInput): Promise<AttachmentRow> {
    const form = new FormData();
    form.set('ownerType', input.ownerType);
    form.set('ownerId', input.ownerId);
    form.set('kind', input.kind);
    if (input.itemKey) form.set('itemKey', input.itemKey);
    form.set('file', input.file, 'photo');
    const res = await this.send('/api/v1/attachments', { method: 'POST', body: form });
    return ((await res.json()) as { data: AttachmentRow }).data;
  }

  async photoUrl(id: string): Promise<string> {
    return `/api/v1/attachments/${id}`;
  }

  async backupExport(): Promise<BackupFile> {
    const res = await this.send('/api/v1/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'export' }) });
    return ((await res.json()) as { data: BackupFile }).data;
  }

  async backupRestore(data: unknown, opts: { dryRun: boolean }): Promise<RestoreReport> {
    const res = await this.send('/api/v1/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'restore', dryRun: opts.dryRun, confirm: opts.dryRun ? undefined : 'RESTORE', data }) });
    return ((await res.json()) as { data: RestoreReport }).data;
  }

  async changePassword(current: string, next: string): Promise<void> {
    await this.send('/api/v1/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ current, next }) });
  }

  async logout(): Promise<void> {
    await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => undefined);
    this.csrf = null;
  }
}
