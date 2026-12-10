'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { AppError, isAppError } from '@/core/errors';
import { AppProvider, clearQueryCache, invalidate, PrefsProvider, ToastProvider, usePrefs, type Locale, type Me } from './app';
import { HttpPort } from './http-port';
import { errorText } from './labels';
import type { Port } from './port';
import { Screens } from './screens';
import { Logo, Shell } from './shell';
import { Btn, Skeleton, Toasts } from './ui';

function Boot({ mode }: { mode: 'http' | 'demo' }) {
  const { t, locale, setLocale, setTheme } = usePrefs();
  const [port, setPort] = useState<Port | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [personaEpoch, setPersonaEpoch] = useState(0);

  useEffect(() => {
    let live = true;
    const fail = (e: unknown) => live && setError(isAppError(e) ? e : new AppError('INTERNAL', e instanceof Error ? e.message : 'Failed to start'));
    if (mode === 'http') {
      setPort(new HttpPort(() => window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)));
    } else {
      // The demo database (WebAssembly) is loaded only on /demo, never in the real app bundle.
      import('./demo-port')
        .then(({ DemoPort }) =>
          DemoPort.create(() => {
            clearQueryCache();
            setPersonaEpoch((n) => n + 1);
            invalidate();
          }),
        )
        .then((p) => live && setPort(p), fail);
    }
    return () => {
      live = false;
    };
  }, [mode]);

  const loadMe = useCallback(() => {
    if (!port) return;
    port.call('session.me').then(
      (m) => {
        setMe(m);
        // First visit on this device: adopt the profile / organisation defaults.
        if (!localStorage.getItem('gl.locale')) setLocale(m.user.locale ?? m.org.defaultLocale);
        if (!localStorage.getItem('gl.theme') && m.user.theme !== 'system') setTheme(m.user.theme);
      },
      (e: unknown) => {
        if (isAppError(e) && e.code === 'UNAUTHORIZED') return; // HttpPort redirects to /login
        setError(isAppError(e) ? e : new AppError('INTERNAL', 'Failed to load the session'));
      },
    );
  }, [port, setLocale, setTheme]);
  useEffect(loadMe, [loadMe, personaEpoch]);

  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);

  const ctx = useMemo(() => (port && me ? { port, me, reloadMe: loadMe } : null), [port, me, loadMe]);

  if (error) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-6 text-center" role="alert">
        <Logo />
        <p className="font-semibold">{t('起動できませんでした', 'Could not start')}</p>
        <p className="text-sm text-muted">{errorText(error, locale)}</p>
        <Btn onClick={() => window.location.reload()}>{t('再読み込み', 'Reload')}</Btn>
      </div>
    );
  }
  if (!ctx) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6" role="status" aria-live="polite">
        <Logo />
        <p className="text-sm text-muted">{mode === 'demo' ? t('デモ用データベースをこのブラウザ内に準備しています…（初回は数秒かかります）', 'Preparing the demo database inside this browser… (a few seconds on first load)') : t('読み込み中…', 'Loading…')}</p>
        <Skeleton rows={4} />
      </div>
    );
  }
  return (
    <AppProvider value={ctx}>
      <Shell>
        <Screens />
      </Shell>
      <Toasts />
    </AppProvider>
  );
}

export function AppRoot({ mode, initialLocale }: { mode: 'http' | 'demo'; initialLocale: Locale }) {
  return (
    <PrefsProvider initialLocale={initialLocale}>
      <ToastProvider>
        <Suspense fallback={null}>
          <Boot mode={mode} />
        </Suspense>
      </ToastProvider>
    </PrefsProvider>
  );
}
