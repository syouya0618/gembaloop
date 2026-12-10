'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { AppError, isAppError } from '@/core/errors';
import { errorText } from './labels';
import type { OpInput, OpName, OpOutput, Port } from './port';

// ------------------------------------------------------------------ locale & theme
export type Locale = 'ja' | 'en';
export type Theme = 'system' | 'dark' | 'light';
/** Inline bilingual text: both languages always sit next to each other, so a translation can never be missing. */
export type T = (ja: string, en: string) => string;

const LOCALE_KEY = 'gl.locale';
const THEME_KEY = 'gl.theme';

export function applyTheme(theme: Theme): void {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

interface Prefs {
  locale: Locale;
  theme: Theme;
  setLocale(l: Locale): void;
  setTheme(t: Theme): void;
  t: T;
}

const PrefsContext = createContext<Prefs | null>(null);

export function PrefsProvider({ children, initialLocale }: { children: ReactNode; initialLocale: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [theme, setThemeState] = useState<Theme>('system');
  useEffect(() => {
    const l = localStorage.getItem(LOCALE_KEY);
    if (l === 'ja' || l === 'en') setLocaleState(l);
    const th = localStorage.getItem(THEME_KEY);
    if (th === 'dark' || th === 'light' || th === 'system') setThemeState(th);
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => applyTheme('system');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [theme]);
  const value = useMemo<Prefs>(
    () => ({
      locale,
      theme,
      setLocale(l) {
        localStorage.setItem(LOCALE_KEY, l);
        setLocaleState(l);
      },
      setTheme(th) {
        localStorage.setItem(THEME_KEY, th);
        setThemeState(th);
      },
      t: (ja, en) => (locale === 'ja' ? ja : en),
    }),
    [locale, theme],
  );
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): Prefs {
  const v = useContext(PrefsContext);
  if (!v) throw new Error('PrefsProvider is missing');
  return v;
}
export const useT = (): T => usePrefs().t;

// ------------------------------------------------------------------ port, session, cache invalidation
export type Me = OpOutput<'session.me'>;

interface AppCtx {
  port: Port;
  me: Me;
  reloadMe(): void;
}

const AppContext = createContext<AppCtx | null>(null);
export const AppProvider = AppContext.Provider;

export function useApp(): AppCtx {
  const v = useContext(AppContext);
  if (!v) throw new Error('AppProvider is missing');
  return v;
}
export const usePort = (): Port => useApp().port;
/** For components that also render outside the app shell (signage display): null when there is no port. */
export const useOptionalPort = (): Port | null => useContext(AppContext)?.port ?? null;

/** Global "data changed" counter: every successful mutation bumps it and all mounted queries refetch. */
let epoch = 0;
const listeners = new Set<() => void>();
export function invalidate(): void {
  epoch++;
  for (const l of listeners) l();
}
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const useEpoch = (): number => useSyncExternalStore(subscribe, () => epoch, () => 0);

const cache = new Map<string, unknown>();
export function clearQueryCache(): void {
  cache.clear();
}

export interface Query<D> {
  data: D | undefined;
  error: AppError | null;
  /** True only for the very first load (nothing to show yet). Refetches keep the previous data on screen. */
  loading: boolean;
  refreshing: boolean;
  reload(): void;
}

/**
 * Loads one read operation. Shows cached data immediately when returning to a screen (stale-while-revalidate),
 * refetches after any mutation, and never throws: screens render `error` / skeleton / data explicitly.
 */
export function useOp<N extends OpName>(name: N, input?: OpInput<N>, opts: { enabled?: boolean } = {}): Query<OpOutput<N>> {
  const { port } = useApp();
  const inputJson = JSON.stringify(input ?? {});
  const key = `${port.kind}:${port.demo?.current ?? ''}:${name}:${inputJson}`;
  const enabled = opts.enabled ?? true;
  const e = useEpoch();
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; data: OpOutput<N> | undefined; error: AppError | null; busy: boolean }>(() => ({ key, data: cache.get(key) as OpOutput<N> | undefined, error: null, busy: enabled }));
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState((s) => (s.key === key ? { ...s, busy: true } : { key, data: cache.get(key) as OpOutput<N> | undefined, error: null, busy: true }));
    port
      .call(name, JSON.parse(inputJson) as OpInput<N>)
      .then((data) => {
        cache.set(key, data);
        if (live) setState({ key, data, error: null, busy: false });
      })
      .catch((err: unknown) => {
        if (live) setState((s) => ({ key, data: s.key === key ? s.data : undefined, error: isAppError(err) ? err : new AppError('INTERNAL', 'Unexpected error'), busy: false }));
      });
    return () => {
      live = false;
    };
  }, [port, name, key, inputJson, enabled, e, tick]);
  const current = state.key === key ? state : { key, data: cache.get(key) as OpOutput<N> | undefined, error: null, busy: enabled };
  return { data: current.data, error: current.error, loading: current.busy && current.data === undefined, refreshing: current.busy && current.data !== undefined, reload: useCallback(() => setTick((n) => n + 1), []) };
}

// ------------------------------------------------------------------ toasts
export interface Toast {
  id: number;
  tone: 'ok' | 'danger' | 'info';
  text: string;
}
const ToastContext = createContext<{ toasts: Toast[]; push(tone: Toast['tone'], text: string): void; dismiss(id: number): void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (tone: Toast['tone'], text: string) => {
      const id = ++seq.current;
      setToasts((ts) => [...ts.slice(-3), { id, tone, text }]);
      window.setTimeout(() => dismiss(id), tone === 'danger' ? 9000 : 4500);
    },
    [dismiss],
  );
  const value = useMemo(() => ({ toasts, push, dismiss }), [toasts, push, dismiss]);
  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}

export function useToasts() {
  const v = useContext(ToastContext);
  if (!v) throw new Error('ToastProvider is missing');
  return v;
}

/**
 * Runs a mutation with honest state: `saving` while in flight, a toast only after the server confirmed,
 * and a localized error (including optimistic-concurrency conflicts) when it failed.
 */
export function useAction(): { run<R>(fn: () => Promise<R>, opts?: { ok?: string; silent?: boolean }): Promise<R | undefined>; saving: boolean; error: AppError | null; clearError(): void } {
  const { push } = useToasts();
  const { locale } = usePrefs();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const run = useCallback(
    async <R,>(fn: () => Promise<R>, opts: { ok?: string; silent?: boolean } = {}): Promise<R | undefined> => {
      setSaving(true);
      setError(null);
      try {
        const out = await fn();
        invalidate();
        if (opts.ok) push('ok', opts.ok);
        return out;
      } catch (err) {
        const e = isAppError(err) ? err : new AppError('INTERNAL', 'Unexpected error');
        setError(e);
        if (!opts.silent) push('danger', errorText(e, locale));
        // A conflict means our copy is stale: refetch so the user sees the current state.
        if (e.code === 'CONFLICT') invalidate();
        return undefined;
      } finally {
        setSaving(false);
      }
    },
    [push, locale],
  );
  return { run, saving, error, clearError: useCallback(() => setError(null), []) };
}

// ------------------------------------------------------------------ routing inside the app shell
export interface Route {
  /** Path segments after the base, e.g. ['improvements', '<id>']. */
  segments: string[];
  query: URLSearchParams;
  path: string;
  href(to: string): string;
  go(to: string, opts?: { replace?: boolean }): void;
}

export function useRoute(): Route {
  const { port } = useApp();
  const pathname = usePathname() ?? port.base;
  const search = useSearchParams();
  const rel = pathname.startsWith(port.base) ? pathname.slice(port.base.length) : '';
  const segments = useMemo(() => rel.split('/').filter(Boolean).map((s) => decodeURIComponent(s)), [rel]);
  const href = useCallback((to: string) => `${port.base}${to === '/' ? '' : to}`, [port.base]);
  const go = useCallback(
    (to: string, opts: { replace?: boolean } = {}) => {
      // Native history calls are integrated with the Next.js router: no server round trip for in-app navigation.
      if (opts.replace) window.history.replaceState(null, '', href(to));
      else window.history.pushState(null, '', href(to));
      window.scrollTo(0, 0);
    },
    [href],
  );
  return useMemo(() => ({ segments, query: new URLSearchParams(search?.toString() ?? ''), path: `/${segments.join('/')}`, href, go }), [segments, search, href, go]);
}

/** In-app link: a real <a href> (works with new-tab, copy link, no-JS) that navigates client-side on plain clicks. */
export function A({ to, children, className, ...rest }: { to: string; children: ReactNode; className?: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const route = useRoute();
  const onClick = (ev: MouseEvent<HTMLAnchorElement>) => {
    rest.onClick?.(ev);
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    route.go(to);
  };
  return (
    <a {...rest} href={route.href(to)} className={className} onClick={onClick}>
      {children}
    </a>
  );
}

// ------------------------------------------------------------------ connectivity
export function useOnline(): boolean {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener('online', cb);
      window.addEventListener('offline', cb);
      return () => {
        window.removeEventListener('online', cb);
        window.removeEventListener('offline', cb);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

export const newRequestId = (): string => crypto.randomUUID().replace(/-/g, '');
