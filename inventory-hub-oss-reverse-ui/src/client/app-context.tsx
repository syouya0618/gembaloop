"use client";

import { createContext, useContext } from "react";
import type { CountLine, SessionListEntry } from "../domain/api.ts";
import type { Me, WorkspaceSettings } from "../domain/types.ts";
import type { Locale, TFunction } from "../i18n/index.ts";
import type { DataPort, LineInput } from "./port.ts";

export type Theme = "light" | "dark" | "system";

export interface EntryRequest {
  line?: CountLine;
  prefill?: Partial<LineInput>;
  /** Changes on every scan (Date.now()) so the same code scanned twice is handled twice. */
  scan?: number;
}

export interface AppState {
  port: DataPort;
  /** Path of the screens: "/app", "/demo", or the demo under a static site's path (e.g. "/inventory-hub-oss/demo"). */
  base: string;
  /** PUBLIC_ORIGIN from the server configuration (used for invitation/reset links); null when not configured. */
  publicOrigin: string | null;
  me: Me;
  workspace: WorkspaceSettings;
  setWorkspace: (ws: WorkspaceSettings) => void;
  setMe: (me: Me) => void;
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: TFunction;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  sessions: SessionListEntry[];
  sessionsLoaded: boolean;
  reloadSessions: () => Promise<void>;
  current: SessionListEntry | null;
  selectSession: (id: string) => void;
  /** Increments whenever data of the current session changed (here or on another device). */
  revision: number;
  bump: () => void;
  online: boolean;
  openEntry: (request?: EntryRequest) => void;
  openScanner: () => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside <AppRoot>");
  return ctx;
}

export function setCookie(name: string, value: string): void {
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not available in Safari
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
}
