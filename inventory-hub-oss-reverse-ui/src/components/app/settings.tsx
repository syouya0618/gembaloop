"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/client/app-context.tsx";
import { resetDemo } from "@/client/demo/demo-port.ts";
import type { CustomField } from "@/domain/types.ts";
import type { Locale } from "@/i18n/index.ts";
import { Icon } from "../icons.tsx";
import { ConfirmDialog, Dialog, ErrorBox, errorText, Field, fieldErrors, Notice, PageHead, useToast } from "../ui.tsx";
import { MobileMenu } from "./shell.tsx";

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

export function SettingsScreen() {
  const app = useApp();
  const { t, me, port, base } = app;
  const [guide, setGuide] = useState<null | "cloud" | "self">(null);
  const demo = port.mode === "demo";
  return (
    <>
      <PageHead
        caps={t("settings.caps")}
        title={t("settings.title")}
        sub={t("settings.subtitle")}
        actions={
          <Link className="btnlike" href={`${base}/help`}>
            <Icon name="book" />
            {t("settings.docs")}
          </Link>
        }
      />
      <MobileMenu />
      <div className="cards3">
        <div className="panel feature">
          <div className="caps">{t("settings.demoCaps")}</div>
          <div className="bigicon">
            <Icon name="dash" />
          </div>
          <h3>{t("settings.demoTitle")}</h3>
          <p>{t("settings.demoText")}</p>
          <a className="btnlike" href={demo ? base : "/demo"}>
            <Icon name="arrow" />
            {t("settings.demoButton")}
          </a>
        </div>
        <div className="panel feature">
          <div className="caps">{t("settings.cloudCaps")}</div>
          <div className="bigicon">
            <Icon name="link" />
          </div>
          <h3>{t("settings.cloudTitle")}</h3>
          <p>{t("settings.cloudText")}</p>
          <button type="button" onClick={() => setGuide("cloud")}>
            <Icon name="arrow" />
            {t("settings.howTo")}
          </button>
        </div>
        <div className="panel feature">
          <div className="caps">{t("settings.selfCaps")}</div>
          <div className="bigicon">
            <Icon name="code" />
          </div>
          <h3>{t("settings.selfTitle")}</h3>
          <p>{t("settings.selfText")}</p>
          <button type="button" onClick={() => setGuide("self")}>
            <Icon name="arrow" />
            {t("settings.howTo")}
          </button>
        </div>
      </div>
      <AppearancePanel />
      {!demo && <ProfilePanel />}
      {me.role === "admin" && <WorkspacePanel />}
      <DataPanel />
      {guide && <GuideDialog kind={guide} onClose={() => setGuide(null)} />}
    </>
  );
}

function AppearancePanel() {
  const app = useApp();
  const { t, theme, locale } = app;
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as InstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);
  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div className="panelhead">
        <h2>{t("settings.appearance")}</h2>
      </div>
      <div className="sessionrow">
        <div>
          <h3>{t("settings.appearance")}</h3>
          <small>{t("settings.appearanceSub")}</small>
        </div>
        <fieldset className="actions plain">
          <legend className="sr-only">{t("settings.appearance")}</legend>
          {(["light", "dark", "system"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={theme === v}
              className={theme === v ? "primary" : ""}
              onClick={() => app.setTheme(v)}
            >
              <Icon name={v === "light" ? "sun" : v === "dark" ? "moon" : "contrast"} />
              {t(`settings.theme${v[0]?.toUpperCase()}${v.slice(1)}`)}
            </button>
          ))}
        </fieldset>
      </div>
      <div className="sessionrow">
        <div>
          <h3>{t("settings.language")}</h3>
          <small>{t("settings.languageSub")}</small>
        </div>
        <fieldset className="actions plain">
          <legend className="sr-only">{t("settings.language")}</legend>
          {(["ja", "en"] as Locale[]).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={locale === l}
              lang={l}
              className={locale === l ? "primary" : ""}
              onClick={() => app.setLocale(l)}
            >
              {l === "ja" ? "日本語" : "English"}
            </button>
          ))}
        </fieldset>
      </div>
      <div className="sessionrow">
        <div>
          <h3>{t("settings.install")}</h3>
          <small>{t("settings.installHint")}</small>
          <small style={{ display: "block" }}>{t("settings.offlinePolicy")}</small>
        </div>
        {installEvent && (
          <button
            type="button"
            onClick={async () => {
              await installEvent.prompt();
              setInstallEvent(null);
            }}
          >
            <Icon name="download" />
            {t("settings.installButton")}
          </button>
        )}
      </div>
    </div>
  );
}

function ProfilePanel() {
  const app = useApp();
  const { t, me, port } = app;
  const toast = useToast();
  const [name, setName] = useState(me.displayName);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div className="panelhead">
        <h2>{t("settings.profile")}</h2>
        <span className="muted tiny mono">
          {me.loginId} · {t(`roles.${me.role}`)}
        </span>
      </div>
      <div className="panelbody">
        {error && <ErrorBox text={error} />}
        <form
          className="actions"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const updated = await port.updateProfile({ displayName: name.trim(), locale: app.locale, theme: app.theme });
              app.setMe(updated);
              toast(t("settings.profileSaved"));
            } catch (err) {
              setError(errorText(t, err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label={t("settings.displayName")}>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
          </Field>
          <button type="submit" disabled={busy || !name.trim()} style={{ alignSelf: "flex-end" }}>
            {t("common.save")}
          </button>
        </form>
        <form
          className="formgrid"
          style={{ marginTop: 16 }}
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            setErrors({});
            try {
              await port.changePassword(current, next);
              setCurrent("");
              setNext("");
              toast(t("settings.passwordChanged"));
            } catch (err) {
              setErrors(fieldErrors(t, err));
              setError(errorText(t, err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label={t("settings.currentPassword")} error={errors.currentPassword}>
            <input
              className="field"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </Field>
          <Field label={t("settings.newPassword")} hint={t("auth.passwordHint")} error={errors.newPassword}>
            <input className="field" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </Field>
          <div className="full">
            <button type="submit" disabled={busy || !current || next.length < 10}>
              <Icon name="lock" />
              {t("settings.changePassword")}
            </button>
          </div>
        </form>
        <div style={{ marginTop: 16 }}>
          <button
            type="button"
            onClick={async () => {
              try {
                await port.logout();
              } finally {
                window.location.href = "/login";
              }
            }}
          >
            <Icon name="logout" />
            {t("common.signOut")}
          </button>
        </div>
      </div>
    </div>
  );
}

function WorkspacePanel() {
  const app = useApp();
  const { t, workspace, port } = app;
  const toast = useToast();
  const [name, setName] = useState(workspace.name);
  const [defaultLocale, setDefaultLocale] = useState(workspace.defaultLocale);
  const [retention, setRetention] = useState(String(workspace.retentionDays));
  const [fields, setFields] = useState<CustomField[]>(workspace.customFields);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div className="panelhead">
        <h2>{t("settings.workspace")}</h2>
      </div>
      <form
        className="panelbody"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const updated = await port.updateWorkspace({
              name: name.trim(),
              defaultLocale,
              retentionDays: Number(retention),
              customFields: fields.map((f) => ({ key: f.key.trim(), label: f.label.trim() })),
              expectedVersion: workspace.version,
            });
            app.setWorkspace(updated);
            toast(t("settings.workspaceSaved"));
          } catch (err) {
            setError(errorText(t, err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {error && <ErrorBox text={error} />}
        <div className="formgrid">
          <Field label={t("settings.workspaceName")} required requiredLabel={t("common.required")}>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </Field>
          <Field label={t("settings.defaultLocale")}>
            <select value={defaultLocale} onChange={(e) => setDefaultLocale(e.target.value as "ja" | "en")}>
              <option value="ja">日本語</option>
              <option value="en">English</option>
            </select>
          </Field>
          <Field label={t("settings.retentionDays")} hint={t("settings.retentionHint")}>
            <input
              className="field"
              type="number"
              min={1}
              max={3650}
              inputMode="numeric"
              value={retention}
              onChange={(e) => setRetention(e.target.value)}
            />
          </Field>
          <div className="full">
            <div className="label">
              <span>{t("settings.customFields")}</span>
            </div>
            <p className="fieldhint">{t("settings.customFieldsHint")}</p>
            <p className="fieldhint">{t("settings.removeFieldHint")}</p>
            {fields.map((f, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: draft rows have no id until saved and keep their order
              <div className="actions" key={`field-${i}`} style={{ marginTop: 8 }}>
                <input
                  className="field mono"
                  style={{ maxWidth: 180 }}
                  value={f.key}
                  aria-label={`${t("settings.fieldKey")} ${i + 1}`}
                  placeholder={t("settings.fieldKeyExample")}
                  onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}
                />
                <input
                  className="field"
                  style={{ maxWidth: 240 }}
                  value={f.label}
                  aria-label={`${t("settings.fieldLabel")} ${i + 1}`}
                  placeholder={t("settings.fieldLabel")}
                  onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                />
                <button
                  type="button"
                  className="iconbtn"
                  aria-label={t("settings.removeField")}
                  onClick={() => setFields(fields.filter((_, j) => j !== i))}
                >
                  <Icon name="trash" />
                </button>
              </div>
            ))}
            {fields.length < 5 && (
              <button
                type="button"
                className="small"
                style={{ marginTop: 8 }}
                onClick={() => setFields([...fields, { key: "", label: "" }])}
              >
                <Icon name="plus" />
                {t("settings.addField")}
              </button>
            )}
          </div>
        </div>
        <div className="actions" style={{ marginTop: 14 }}>
          <button type="submit" className="primary" disabled={busy}>
            <Icon name="check" />
            {t("common.save")}
          </button>
        </div>
      </form>
    </div>
  );
}

function DataPanel() {
  const app = useApp();
  const { t, port, me, locale, base } = app;
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const demo = port.mode === "demo";
  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div className="panelhead">
        <h2>{t("settings.data")}</h2>
      </div>
      {demo ? (
        <div className="sessionrow">
          <div>
            <h3>{t("settings.demoReset")}</h3>
            <small>{t("settings.demoResetBody")}</small>
          </div>
          <button type="button" onClick={() => setConfirmReset(true)}>
            <Icon name="refresh" />
            {t("settings.demoReset")}
          </button>
        </div>
      ) : me.role === "admin" ? (
        <>
          <form
            className="sessionrow"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await port.downloadBackup(password);
                setPassword("");
                toast(t("settings.backupDone"));
              } catch (err) {
                setError(fieldErrors(t, err).password ?? errorText(t, err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <div style={{ flex: 1, minWidth: 240 }}>
              <h3>{t("settings.backupTitle")}</h3>
              <small>{t("settings.backupHint")}</small>
              {error && <ErrorBox text={error} />}
            </div>
            <div className="actions">
              <input
                className="field"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-label={t("settings.backupPassword")}
                placeholder={t("settings.backupPassword")}
                style={{ width: 240 }}
              />
              <button type="submit" disabled={busy || !password}>
                <Icon name="download" />
                {t("settings.backupButton")}
              </button>
            </div>
          </form>
          <div className="sessionrow">
            <div>
              <h3>{t("settings.auditVerify")}</h3>
            </div>
            <Link className="btnlike" href={`${base}/audit`}>
              <Icon name="shield" />
              {t("nav.audit")}
            </Link>
          </div>
        </>
      ) : (
        <div className="panelbody">
          <Notice icon="lock">{t("masters.readOnly")}</Notice>
        </div>
      )}
      <ConfirmDialog
        open={confirmReset}
        title={t("settings.demoResetTitle")}
        confirmLabel={t("settings.demoReset")}
        cancelLabel={t("common.cancel")}
        danger
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          resetDemo(locale);
          setConfirmReset(false);
          toast(t("settings.demoResetDone"));
          window.location.href = base;
        }}
      >
        <p>{t("settings.demoResetBody")}</p>
      </ConfirmDialog>
    </div>
  );
}

const GUIDE_STEPS = {
  cloud: ["guideCloud1", "guideCloud2", "guideCloud3", "guideCloud4", "guideCloud5"],
  self: ["guideSelf1", "guideSelf2", "guideSelf3", "guideSelf4"],
} as const;

function GuideDialog({ kind, onClose }: { kind: "cloud" | "self"; onClose: () => void }) {
  const { t } = useApp();
  const steps = GUIDE_STEPS[kind].map((key) => t(`settings.${key}`));
  return (
    <Dialog
      open
      title={kind === "cloud" ? t("settings.cloudTitle") : t("settings.selfTitle")}
      onClose={onClose}
      closeLabel={t("common.close")}
    >
      <ol className="steps">
        {steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </Dialog>
  );
}
