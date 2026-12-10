"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { ApiError, NetworkError } from "@/client/api.ts";
import type { TFunction } from "@/i18n/index.ts";
import { Icon, type IconName } from "./icons.tsx";

/* ---------- Errors ---------- */

export function errorText(t: TFunction, error: unknown): string {
  if (error instanceof NetworkError) return t("errors.network");
  if (error instanceof ApiError) {
    const key = `errors.${error.code}`;
    const text = t(key, { line: String(error.details?.line ?? "?") });
    const base = text === key ? t("errors.internal") : text;
    return error.status >= 500 && error.requestId ? `${base} ${t("errors.requestId", { id: error.requestId.slice(0, 8) })}` : base;
  }
  return t("errors.internal");
}

/** Field level messages from a 422 validation error: { fieldName: translated message }. */
export function fieldErrors(t: TFunction, error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || error.code !== "validation" || !error.details) return {};
  const out: Record<string, string> = {};
  for (const [field, code] of Object.entries(error.details)) {
    const key = `fields.${String(code)}`;
    const text = t(key);
    out[field] = text === key ? t("fields.invalid") : text;
  }
  return out;
}

/* ---------- Toasts ---------- */

type ToastKind = "info" | "warn" | "error";
interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}
const ToastContext = createContext<(text: string, kind?: ToastKind) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const push = useCallback((text: string, kind: ToastKind = "info") => {
    const id = next.current++;
    setItems((list) => [...list.slice(-2), { id, text, kind }]);
    setTimeout(() => setItems((list) => list.filter((x) => x.id !== id)), kind === "error" ? 7000 : 4000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={`toast ${item.kind === "info" ? "" : item.kind}`}>
            {item.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

/* ---------- Dialog (native <dialog>: focus trap, Escape and inert background for free) ---------- */

export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
  wide = false,
  closeLabel,
  testId,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  closeLabel: string;
  testId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  useEffect(() => {
    const dialog = ref.current;
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? "wide" : ""}`}
      aria-labelledby={titleId}
      data-testid={testId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <div className="dialog-inner">
          <header>
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="iconbtn ghost" onClick={onClose} aria-label={closeLabel}>
              <Icon name="close" />
            </button>
          </header>
          <div className="content">{children}</div>
          {footer && <footer>{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  danger = false,
  busy = false,
  confirmDisabled = false,
  error,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  danger?: boolean;
  busy?: boolean;
  confirmDisabled?: boolean;
  error?: string | null;
}) {
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onCancel}
      closeLabel={cancelLabel}
      footer={
        <>
          <button type="button" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? "danger solid" : "primary"}
            onClick={onConfirm}
            disabled={busy || confirmDisabled}
            aria-busy={busy}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      {error && <ErrorBox text={error} />}
      {children}
    </Dialog>
  );
}

/* ---------- Small building blocks ---------- */

export function PageHead({ caps, title, sub, actions }: { caps: string; title: string; sub: string; actions?: ReactNode }) {
  return (
    <div className="pagehead">
      <div>
        <div className="caps">{caps}</div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Pill({ kind = "", children }: { kind?: "" | "ok" | "warn" | "danger"; children: ReactNode }) {
  return <span className={`pill ${kind}`}>{children}</span>;
}

export function Notice({ icon = "shield", kind = "", children }: { icon?: IconName; kind?: "" | "warn" | "danger"; children: ReactNode }) {
  return (
    <div className={`notice ${kind}`} role={kind === "danger" ? "alert" : undefined}>
      <Icon name={icon} />
      <div>{children}</div>
    </div>
  );
}

export function ErrorBox({ text, onRetry, retryLabel }: { text: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <div className="notice danger" role="alert">
      <Icon name="alert" />
      <div>{text}</div>
      {onRetry && (
        <button type="button" className="small" onClick={onRetry}>
          <Icon name="refresh" />
          {retryLabel}
        </button>
      )}
    </div>
  );
}

export function Empty({ icon = "box", title, children }: { icon?: IconName; title?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      {title && <h3>{title}</h3>}
      {children && <div>{children}</div>}
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      {label}
    </div>
  );
}

export function Field({
  label,
  required,
  hint,
  error,
  full,
  children,
  requiredLabel,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  full?: boolean;
  children: ReactNode;
  requiredLabel?: string;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the form control is passed in as children
    <label className={full ? "full" : undefined}>
      <span>
        {label}
        {required && (
          <>
            {" "}
            <b className="required" aria-hidden="true">
              *
            </b>
            <span className="sr-only">{requiredLabel}</span>
          </>
        )}
      </span>
      {children}
      {hint && <span className="fieldhint">{hint}</span>}
      {error && (
        <span className="fielderror" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export function Metric({
  label,
  value,
  sub,
  icon,
  warn = false,
}: {
  label: string;
  value: number;
  sub: string;
  icon: IconName;
  warn?: boolean;
}) {
  return (
    <div className="metric">
      <div className="label">
        {label}
        <Icon name={icon} />
      </div>
      <div className={`value ${warn && value > 0 ? "warn" : ""}`}>{String(value).padStart(2, "0")}</div>
      <small>{sub}</small>
    </div>
  );
}

export function ProgressRing({ percent, label }: { percent: number; label: string }) {
  const circumference = 2 * Math.PI * 43;
  return (
    <div className="ring" role="img" aria-label={`${label} ${percent}%`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="43" fill="none" stroke="var(--line)" strokeWidth="8" />
        <circle
          cx="50"
          cy="50"
          r="43"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${(percent / 100) * circumference} ${circumference}`}
        />
      </svg>
      <div className="ringcenter" aria-hidden="true">
        <strong>{percent}%</strong>
        <small>{label}</small>
      </div>
    </div>
  );
}

export function CopyField({
  value,
  label,
  copyLabel,
  copiedLabel,
}: {
  value: string;
  label: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="secret-box">
      <input className="field" readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            // Clipboard API unavailable (http on LAN): the text field stays selectable.
          }
        }}
      >
        {copied ? copiedLabel : copyLabel}
      </button>
    </div>
  );
}
