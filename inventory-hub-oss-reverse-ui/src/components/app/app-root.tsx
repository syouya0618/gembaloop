"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/client/api.ts";
import { AppContext, type AppState, type EntryRequest, setCookie, type Theme } from "@/client/app-context.tsx";
import { createDemoPort } from "@/client/demo/demo-port.ts";
import { useOnline } from "@/client/hooks.ts";
import { httpPort } from "@/client/http-port.ts";
import type { Bootstrap, SessionListEntry } from "@/domain/api.ts";
import { createT, LOCALE_COOKIE, type Locale } from "@/i18n/index.ts";
import { Loading, ToastProvider } from "../ui.tsx";
import { AuditScreen } from "./audit.tsx";
import { CountScreen } from "./count.tsx";
import { DashboardScreen } from "./dashboard.tsx";
import { DuplicatesScreen } from "./duplicates.tsx";
import { EntryDialog } from "./entry-dialog.tsx";
import { HelpScreen } from "./help.tsx";
import { MastersScreen } from "./masters.tsx";
import { ScannerDialog } from "./scanner.tsx";
import { SessionsScreen } from "./sessions.tsx";
import { SettingsScreen } from "./settings.tsx";
import { applyTheme, type Screen, Shell } from "./shell.tsx";
import { UsersScreen } from "./users.tsx";

const SCREENS: Screen[] = ["", "count", "sessions", "duplicates", "masters", "settings", "users", "audit", "help"];
const POLL_MS = 4000;

export function AppRoot({
  mode,
  initial,
  initialLocale,
  initialTheme,
  publicOrigin = null,
  basePath,
}: {
  mode: "live" | "demo";
  initial: Bootstrap | null;
  initialLocale: Locale;
  initialTheme: Theme;
  /** Configured PUBLIC_ORIGIN (shared mode only), so invitation links do not point at the admin's own address. */
  publicOrigin?: string | null;
  /** Where the screens live when not "/demo" or "/app": the static GitHub Pages demo passes its repository path. */
  basePath?: string;
}) {
  const port = useMemo(() => (mode === "demo" ? createDemoPort(initialLocale) : httpPort), [mode, initialLocale]);
  const base = basePath ?? (mode === "demo" ? "/demo" : "/app");
  const pathname = usePathname();
  const segment = (pathname.slice(base.length).split("/")[1] ?? "") as Screen;
  const screen: Screen = SCREENS.includes(segment) ? segment : "";

  const [boot, setBoot] = useState<Bootstrap | null>(initial);
  const [bootError, setBootError] = useState<unknown>(null);
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [theme, setThemeState] = useState<Theme>(initialTheme);
  const [sessions, setSessions] = useState<SessionListEntry[]>([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [entry, setEntry] = useState<EntryRequest | null>(null);
  const [scanner, setScanner] = useState(false);
  const online = useOnline();
  const lastServerRevision = useRef<string | null>(null);
  const t = useMemo(() => createT(locale), [locale]);
  const storageKey = `inventory-hub-current-session-${mode}`;

  useEffect(() => {
    if (boot) return;
    port.bootstrap().then(setBoot, setBootError);
  }, [boot, port]);

  const reloadSessions = useCallback(async () => {
    try {
      const list = await port.listSessions(false);
      setSessions(list);
      setSessionsLoaded(true);
      setCurrentId((prev) => {
        const stored = prev ?? globalThis.localStorage?.getItem(storageKey) ?? null;
        if (stored && list.some((s) => s.id === stored)) return stored;
        return list.find((s) => s.status === "active")?.id ?? list[0]?.id ?? null;
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) window.location.href = "/login";
      setSessionsLoaded(true);
    }
  }, [port, storageKey]);

  useEffect(() => {
    if (boot) void reloadSessions();
  }, [boot, reloadSessions]);

  // Near-real-time updates: poll a tiny revision counter; refetch only when it changes.
  useEffect(() => {
    if (!currentId || !online) return;
    lastServerRevision.current = null;
    let stopped = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const rev = await port.revision(currentId);
        if (stopped) return;
        if (lastServerRevision.current !== null && rev !== lastServerRevision.current) {
          setRevision((r) => r + 1);
          void reloadSessions();
        }
        lastServerRevision.current = rev;
      } catch {
        // Polling failures are silent; the offline badge and save errors inform the user.
      }
    };
    void tick();
    const id = setInterval(tick, POLL_MS);
    const onVisible = () => void tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [currentId, online, port, reloadSessions]);

  const selectSession = useCallback(
    (id: string) => {
      setCurrentId(id);
      try {
        globalThis.localStorage?.setItem(storageKey, id);
      } catch {
        // ignore storage errors
      }
      setRevision((r) => r + 1);
    },
    [storageKey],
  );

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    setCookie(LOCALE_COOKIE, next);
    document.documentElement.lang = next;
  }, []);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    applyTheme(next);
  }, []);

  const bump = useCallback(() => {
    setRevision((r) => r + 1);
    void reloadSessions();
  }, [reloadSessions]);

  if (!boot) {
    return (
      <div className="authpage">{bootError ? <p role="alert">{t("errors.internal")}</p> : <Loading label={t("common.loading")} />}</div>
    );
  }

  const current = sessions.find((s) => s.id === currentId) ?? null;
  const state: AppState = {
    port,
    base,
    publicOrigin,
    me: boot.me,
    workspace: boot.workspace,
    setWorkspace: (workspace) => setBoot((b) => (b ? { ...b, workspace } : b)),
    setMe: (me) => setBoot((b) => (b ? { ...b, me } : b)),
    locale,
    setLocale,
    t,
    theme,
    setTheme,
    sessions,
    sessionsLoaded,
    reloadSessions,
    current,
    selectSession,
    revision,
    bump,
    online,
    openEntry: (request) => setEntry(request ?? {}),
    openScanner: () => setScanner(true),
  };

  return (
    <ToastProvider>
      <AppContext.Provider value={state}>
        <Shell screen={screen}>
          {screen === "" && <DashboardScreen />}
          {screen === "count" && <CountScreen />}
          {screen === "sessions" && <SessionsScreen />}
          {screen === "duplicates" && <DuplicatesScreen />}
          {screen === "masters" && <MastersScreen />}
          {screen === "settings" && <SettingsScreen />}
          {screen === "users" && <UsersScreen />}
          {screen === "audit" && <AuditScreen />}
          {screen === "help" && <HelpScreen />}
        </Shell>
        {entry && <EntryDialog request={entry} onClose={() => setEntry(null)} onOpenScanner={() => setScanner(true)} />}
        {scanner && (
          <ScannerDialog
            onClose={() => setScanner(false)}
            onCode={(code) => {
              setScanner(false);
              setEntry((prev) => ({ ...(prev ?? {}), prefill: { ...(prev?.prefill ?? {}), sku: code }, scan: Date.now() }));
            }}
          />
        )}
      </AppContext.Provider>
    </ToastProvider>
  );
}
