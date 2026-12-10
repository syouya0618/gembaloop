'use client';

import { AlertTriangle, Camera, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed, CircleDot, Clock, Loader2, Lock, RefreshCw, WifiOff, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { AppError } from '@/core/errors';
import { usePort, usePrefs, useT, useToasts, type Query } from './app';
import { errorText, PRIORITY_TONE, priorityLabel, STATUS_TONE, statusLabel, ZONE_TONE, zoneStateLabel, type Tone } from './labels';

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

export function Badge({ tone = 'neutral', children, icon, className }: { tone?: Tone; children: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <span className={cx('badge', `tone-${tone}`, className)}>
      {icon}
      {children}
    </span>
  );
}

const STATUS_ICON: Record<string, ReactNode> = {
  open: <CircleDashed size={13} aria-hidden />,
  in_progress: <CircleDot size={13} aria-hidden />,
  review: <Clock size={13} aria-hidden />,
  done: <CheckCircle2 size={13} aria-hidden />,
};

/** Status is always icon + text, never colour alone. */
export function StatusBadge({ status }: { status: string }) {
  const { locale } = usePrefs();
  return (
    <Badge tone={STATUS_TONE[status] ?? 'neutral'} icon={STATUS_ICON[status]}>
      {statusLabel(status, locale)}
    </Badge>
  );
}

export function PriorityBadge({ priority }: { priority: string }) {
  const { locale, t } = usePrefs();
  return (
    <Badge tone={PRIORITY_TONE[priority] ?? 'neutral'}>
      {t('優先度', 'Priority')}: {priorityLabel(priority, locale)}
    </Badge>
  );
}

const ZONE_ICON: Record<string, ReactNode> = {
  ok: <CheckCircle2 size={13} aria-hidden />,
  in_progress: <CircleDot size={13} aria-hidden />,
  attention: <AlertTriangle size={13} aria-hidden />,
  no_data: <CircleDashed size={13} aria-hidden />,
};

export function ZoneStateBadge({ state }: { state: string }) {
  const { locale } = usePrefs();
  return (
    <Badge tone={ZONE_TONE[state] ?? 'neutral'} icon={ZONE_ICON[state]}>
      {zoneStateLabel(state, locale)}
    </Badge>
  );
}

export function OverdueBadge() {
  const t = useT();
  return (
    <Badge tone="danger" icon={<AlertTriangle size={13} aria-hidden />}>
      {t('期限超過', 'Overdue')}
    </Badge>
  );
}

export function Btn({ busy, primary, danger, ghost, small, large, icon, children, className, ...rest }: { busy?: boolean; primary?: boolean; danger?: boolean; ghost?: boolean; small?: boolean; large?: boolean; icon?: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} aria-busy={busy || undefined} className={cx('btn', primary && 'btn-primary', danger && 'btn-danger', ghost && 'btn-ghost', small && 'btn-sm', large && 'btn-lg', className)}>
      {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function Card({ title, actions, children, className, bodyClass, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; id?: string }) {
  return (
    <section className={cx('card', className)} id={id}>
      {title !== undefined && (
        <header className="card-head">
          <h2 className="text-[0.95rem]">{title}</h2>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={bodyClass ?? 'p-4'}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, sub, actions, back }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {back}
        <h1 className="text-xl leading-tight break-words">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {hint && !error && <p className="mt-1 text-xs text-muted">{hint}</p>}
      {error && (
        <p className="mt-1 text-xs font-semibold text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cx('space-y-2', className)} aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-5" style={{ width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

export function Empty({ title, hint, action }: { title: ReactNode; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <CircleDashed size={28} className="text-muted" aria-hidden />
      <p className="font-semibold">{title}</p>
      {hint && <p className="max-w-md text-sm text-muted">{hint}</p>}
      {action}
    </div>
  );
}

/** One place for the failure states every screen needs: no permission, disconnected, generic failure (with retry). */
export function ErrorBox({ error, retry }: { error: AppError; retry?: () => void }) {
  const { locale, t } = usePrefs();
  const Icon = error.code === 'FORBIDDEN' ? Lock : error.code === 'OFFLINE' ? WifiOff : AlertTriangle;
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <Icon size={28} className={error.code === 'OFFLINE' ? 'text-warn' : 'text-danger'} aria-hidden />
      <p className="font-semibold">{error.code === 'FORBIDDEN' ? t('権限がありません', 'No permission') : error.code === 'OFFLINE' ? t('接続できません', 'Disconnected') : t('読み込めませんでした', 'Could not load')}</p>
      <p className="max-w-md text-sm text-muted">{errorText(error, locale)}</p>
      {retry && error.code !== 'FORBIDDEN' && (
        <Btn small icon={<RefreshCw size={15} aria-hidden />} onClick={retry}>
          {t('再試行', 'Retry')}
        </Btn>
      )}
    </div>
  );
}

/** Renders a query with consistent loading (skeleton) / error / data states. Stale data stays visible during refetch. */
export function QueryView<D>({ q, children, rows = 4 }: { q: Query<D>; children: (data: D) => ReactNode; rows?: number }) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error) return <ErrorBox error={q.error} retry={q.reload} />;
  return (
    <div role="status" aria-live="polite" className="p-4">
      <span className="sr-only">Loading…</span>
      <Skeleton rows={rows} />
    </div>
  );
}

export function Dialog({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const t = useT();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cx('card m-auto w-[calc(100%-1.5rem)] p-0 text-ink backdrop:bg-black/60', wide ? 'max-w-3xl' : 'max-w-lg')}
    >
      <header className="card-head">
        <h2 className="text-base">{title}</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label={t('閉じる', 'Close')}>
          <X size={18} aria-hidden />
        </button>
      </header>
      <div className="max-h-[70dvh] overflow-y-auto p-4">{children}</div>
      {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-line p-3">{footer}</footer>}
    </dialog>
  );
}

export function Seg<V extends string>({ value, onChange, options, label }: { value: V; onChange: (v: V) => void; options: { value: V; label: ReactNode }[]; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const t = useT();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return <p className="px-1 py-2 text-xs text-muted">{t(`${total}件`, `${total} items`)}</p>;
  return (
    <nav className="flex items-center justify-between gap-2 py-2" aria-label={t('ページ', 'Pagination')}>
      <span className="text-xs text-muted">{t(`${total}件中 ${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`, `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)} of ${total}`)}</span>
      <div className="flex items-center gap-1">
        <Btn small disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t('前のページ', 'Previous page')}>
          <ChevronLeft size={16} aria-hidden />
        </Btn>
        <span className="px-2 text-sm tabular-nums">
          {page} / {pages}
        </span>
        <Btn small disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t('次のページ', 'Next page')}>
          <ChevronRight size={16} aria-hidden />
        </Btn>
      </div>
    </nav>
  );
}

/** Private photo: resolved through the port (authenticated URL on the server, object URL in the demo). */
export function Photo({ id, alt, className }: { id: string; alt: string; className?: string }) {
  const port = usePort();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setUrl(null);
    setFailed(false);
    port.photoUrl(id).then(
      (u) => live && setUrl(u),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [port, id]);
  if (failed) return <div className={cx('flex items-center justify-center bg-neutral-soft text-xs text-muted', className)}>{alt}</div>;
  if (!url) return <div className={cx('skeleton', className)} aria-hidden />;
  // eslint-disable-next-line @next/next/no-img-element -- private, authenticated bytes; the image optimizer must not cache them
  return <img src={url} alt={alt} className={cx('object-cover', className)} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

export function PhotoPicker({ onPick, busy, label }: { onPick: (file: File) => void; busy?: boolean; label?: ReactNode }) {
  const ref = useRef<HTMLInputElement>(null);
  const t = useT();
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onPick(f);
          e.target.value = '';
        }}
      />
      <Btn small busy={busy} icon={<Camera size={16} aria-hidden />} onClick={() => ref.current?.click()}>
        {label ?? t('写真を追加', 'Add photo')}
      </Btn>
    </>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useToasts();
  const t = useT();
  return (
    <div className="no-print pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-3 lg:bottom-6" aria-live="polite" role="status">
      {toasts.map((x) => (
        <div key={x.id} className={cx('card pointer-events-auto flex max-w-md items-start gap-2 px-3 py-2 text-sm', x.tone === 'danger' && 'border-danger', x.tone === 'ok' && 'border-ok')}>
          {x.tone === 'danger' ? <AlertTriangle size={18} className="mt-0.5 shrink-0 text-danger" aria-hidden /> : <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-ok" aria-hidden />}
          <span className="min-w-0 break-words">{x.text}</span>
          <button type="button" onClick={() => dismiss(x.id)} aria-label={t('閉じる', 'Dismiss')} className="-mr-1 shrink-0 rounded p-1 text-muted hover:text-ink">
            <X size={15} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Meter({ value, label }: { value: number | null; label: string }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-soft" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined} aria-valuetext={value === null ? 'n/a' : `${value}%`}>
      <div className="h-full rounded-full bg-accent" style={{ width: `${value ?? 0}%` }} />
    </div>
  );
}
