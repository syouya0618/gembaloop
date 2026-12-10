"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { setCookie, useApp } from "@/client/app-context.tsx";
import { Icon, type IconName, Logo } from "../icons.tsx";

export type Screen = "" | "count" | "sessions" | "duplicates" | "masters" | "settings" | "users" | "audit" | "help";

const MAIN: [Screen, IconName, string][] = [
  ["", "dash", "nav.dashboard"],
  ["count", "box", "nav.count"],
  ["sessions", "clip", "nav.sessions"],
  ["duplicates", "layers", "nav.duplicates"],
];

/** Management destinations the signed-in user may open (sidebar and the phone menu share this list). */
function manageEntries(admin: boolean, live: boolean): [Screen, IconName, string][] {
  const entries: [Screen, IconName, string][] = [];
  if (admin) entries.push(["masters", "box", "nav.masters"]);
  entries.push(["settings", "settings", "nav.settings"]);
  if (admin && live) entries.push(["users", "users", "nav.users"]);
  if (admin) entries.push(["audit", "history", "nav.audit"]);
  entries.push(["help", "book", "nav.help"]);
  return entries;
}

/** Bottom-bar tabs on phones; everything else is reachable through MobileMenu on the "More" (settings) screen. */
const BOTTOM_BAR: Screen[] = ["", "count", "sessions", "settings"];

/**
 * Shown only at phone widths (CSS), where the sidebar is hidden: lists every destination that is not in the bottom
 * bar, so admins can reach masters/users/audit and everyone can reach duplicates.
 */
export function MobileMenu() {
  const { t, base, me, port } = useApp();
  const href = (s: Screen) => (s ? `${base}/${s}` : base);
  // "help" is left out: the settings page header (where this menu is shown) already links to it.
  const entries = [...MAIN, ...manageEntries(me.role === "admin", port.mode === "live")].filter(
    ([s]) => !BOTTOM_BAR.includes(s) && s !== "help",
  );
  return (
    <nav className="mobilemenu" aria-label={t("common.menu")}>
      {entries.map(([s, icon, key]) => (
        <Link key={s} href={href(s)} className="mobilemenuitem">
          <Icon name={icon} />
          {t(key)}
        </Link>
      ))}
    </nav>
  );
}

export function Shell({ screen, children }: { screen: Screen; children: React.ReactNode }) {
  const app = useApp();
  const { t, base, me, workspace, online, theme } = app;
  const [wire, setWire] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle("wire", wire);
  }, [wire]);
  const manage = manageEntries(me.role === "admin", app.port.mode === "live");
  const href = (s: Screen) => (s ? `${base}/${s}` : base);
  const title = [...MAIN, ...manage].find(([s]) => s === screen)?.[2] ?? "nav.dashboard";
  const initials = me.displayName
    .split(/\s+/)
    .map((p) => p[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const nextTheme = theme === "dark" ? "light" : theme === "light" ? "system" : "dark";

  return (
    <>
      <a className="skip-link" href="#main">
        {t("common.skipToContent")}
      </a>
      <div className="shell">
        <aside className="sidebar" aria-label={t("common.menu")}>
          <Link className="brand" href={href("")}>
            <Logo />
            <div>
              <b>{t("common.appName")}</b>
              <small>{t("common.openSource")}</small>
            </div>
          </Link>
          <div className="workspace">
            <span className="wsicon" aria-hidden="true">
              {(workspace.name[0] ?? "W").toUpperCase()}
            </span>
            <div style={{ minWidth: 0 }}>
              <b>{workspace.name}</b>
              <small>{app.port.mode === "demo" ? t("common.demoMode") : t(`roles.${me.role}`)}</small>
            </div>
          </div>
          <nav className="navgroup" aria-label={t("nav.workspace")}>
            <div className="caps">{t("nav.workspace")}</div>
            {MAIN.map(([s, icon, key]) => (
              <Link key={s} href={href(s)} className={`nav ${screen === s ? "on" : ""}`} aria-current={screen === s ? "page" : undefined}>
                <Icon name={icon} />
                {t(key)}
              </Link>
            ))}
          </nav>
          <nav className="navgroup" aria-label={t("nav.manage")}>
            <div className="caps">{t("nav.manage")}</div>
            {manage.map(([s, icon, key]) => (
              <Link key={s} href={href(s)} className={`nav ${screen === s ? "on" : ""}`} aria-current={screen === s ? "page" : undefined}>
                <Icon name={icon} />
                {t(key)}
              </Link>
            ))}
          </nav>
          <div className="sidebarfoot">
            <div className="sidefootbox">
              {online ? (
                <b>
                  <span className="dot" />
                  {app.port.mode === "demo" ? t("common.demoMode") : t("common.sharedMode")}
                </b>
              ) : (
                <b>
                  <span className="dot off" />
                  {t("common.offline")}
                </b>
              )}
              <small>{online ? (app.port.mode === "demo" ? t("common.demoSub") : t("common.sharedSub")) : t("common.offlineSub")}</small>
              <small className="mono">
                {me.displayName} · {t(`roles.${me.role}`)} · {t("common.version")}
              </small>
            </div>
          </div>
        </aside>
        <section>
          <header className="topbar">
            <div className="crumb">
              <span className="firstcrumb">{workspace.name}</span>
              <span className="firstcrumb" aria-hidden="true">
                /
              </span>
              <b>{t(title)}</b>
            </div>
            <div className="toptools">
              {!online && (
                <span className="modebadge offline" role="status">
                  <Icon name="wifiOff" />
                  {t("common.offline")}
                </span>
              )}
              {app.port.mode === "demo" && <span className="modebadge">{t("common.demoBadge")}</span>}
              <button type="button" className="small wiretoggle" onClick={() => setWire((w) => !w)} aria-pressed={wire}>
                {wire ? t("common.designToggle") : t("common.wireToggle")}
              </button>
              <button
                type="button"
                className="iconbtn"
                onClick={() => app.setTheme(nextTheme)}
                aria-label={`${t("common.themeToggle")}: ${t(`settings.theme${theme[0]?.toUpperCase()}${theme.slice(1)}`)}`}
                title={t("common.themeToggle")}
              >
                <Icon name={theme === "dark" ? "sun" : theme === "light" ? "moon" : "contrast"} />
              </button>
              <Link
                className="avatar"
                href={href("settings")}
                title={me.displayName}
                aria-label={`${me.displayName} — ${t("nav.settings")}`}
              >
                {initials || "?"}
              </Link>
            </div>
          </header>
          <main className="body" id="main" tabIndex={-1}>
            {children}
          </main>
        </section>
      </div>
      <nav className="mobilebar" aria-label={t("common.menu")}>
        <Link href={href("")} className={screen === "" ? "on" : ""} aria-current={screen === "" ? "page" : undefined}>
          <Icon name="dash" />
          {t("nav.mobileHome")}
        </Link>
        <Link href={href("count")} className={screen === "count" ? "on" : ""} aria-current={screen === "count" ? "page" : undefined}>
          <Icon name="box" />
          {t("nav.mobileCount")}
        </Link>
        <button type="button" className="mobileadd" onClick={() => app.openEntry()}>
          <Icon name="plus" />
          {t("nav.mobileAdd")}
        </button>
        <Link
          href={href("sessions")}
          className={screen === "sessions" ? "on" : ""}
          aria-current={screen === "sessions" ? "page" : undefined}
        >
          <Icon name="clip" />
          {t("nav.mobileSessions")}
        </Link>
        <Link
          href={href("settings")}
          className={["settings", "duplicates", "masters", "users", "audit", "help"].includes(screen) ? "on" : ""}
        >
          <Icon name="settings" />
          {t("nav.mobileMore")}
        </Link>
      </nav>
    </>
  );
}

export function applyTheme(theme: "light" | "dark" | "system"): void {
  document.documentElement.dataset.theme = theme;
  setCookie("ih_theme", theme);
}
