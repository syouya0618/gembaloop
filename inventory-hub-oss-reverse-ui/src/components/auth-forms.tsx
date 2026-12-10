"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/client/api.ts";
import { createT, type Locale } from "@/i18n/index.ts";
import { Icon, Logo } from "./icons.tsx";
import { ErrorBox, errorText, Field, fieldErrors, Loading, Notice } from "./ui.tsx";

function AuthCard({ locale, title, children }: { locale: Locale; title: string; children: React.ReactNode }) {
  const t = createT(locale);
  return (
    <main className="authpage">
      <div className="panel authcard">
        <div className="brand">
          <Logo />
          <div>
            <b>{t("common.appName")}</b>
            <small>{t("common.openSource")}</small>
          </div>
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

export function LoginForm({ locale, workspaceName }: { locale: Locale; workspaceName: string }) {
  const t = useMemo(() => createT(locale), [locale]);
  const [loginId, setLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <AuthCard locale={locale} title={t("auth.loginTitle")}>
      <p className="muted">{workspaceName}</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api("POST", "/auth/login", { loginId, password });
            window.location.href = "/app";
          } catch (err) {
            setError(errorText(t, err));
            setBusy(false);
          }
        }}
      >
        {error && <ErrorBox text={error} />}
        <div className="formgrid">
          <Field label={t("auth.loginId")} full>
            <input
              className="field"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              required
            />
          </Field>
          <Field label={t("auth.password")} full>
            <input
              className="field"
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
        </div>
        <button type="submit" className="primary" disabled={busy || !loginId || !password}>
          {t("auth.loginButton")}
        </button>
      </form>
      <p className="fieldhint">{t("auth.noAccount")}</p>
      <p className="fieldhint">{t("auth.forgot")}</p>
      <p>
        <a href="/demo">{t("auth.tryDemo")}</a>
      </p>
    </AuthCard>
  );
}

export function SetupForm({ locale }: { locale: Locale }) {
  const t = useMemo(() => createT(locale), [locale]);
  const [values, setValues] = useState({ setupCode: "", workspaceName: "", loginId: "", displayName: "", password: "", confirm: "" });
  const [uiLocale, setUiLocale] = useState<Locale>(locale);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [k]: e.target.value }));
  return (
    <AuthCard locale={locale} title={t("auth.setupTitle")}>
      <p className="muted">{t("auth.setupIntro")}</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (values.password !== values.confirm) {
            setErrors({ confirm: t("auth.mismatch") });
            return;
          }
          setBusy(true);
          setError(null);
          setErrors({});
          try {
            await api("POST", "/setup", {
              setupCode: values.setupCode,
              workspaceName: values.workspaceName,
              loginId: values.loginId,
              displayName: values.displayName,
              password: values.password,
              locale: uiLocale,
            });
            window.location.href = "/app/sessions?new=1";
          } catch (err) {
            setErrors(fieldErrors(t, err));
            setError(errorText(t, err));
            setBusy(false);
          }
        }}
      >
        {error && <ErrorBox text={error} />}
        <div className="formgrid">
          <Field label={t("auth.setupCode")} hint={t("auth.setupCodeHint")} error={errors.setupCode} full>
            <input
              className="field mono"
              value={values.setupCode}
              onChange={set("setupCode")}
              autoComplete="off"
              autoCapitalize="characters"
              required
            />
          </Field>
          <Field label={t("auth.workspaceName")} error={errors.workspaceName} full>
            <input className="field" value={values.workspaceName} onChange={set("workspaceName")} maxLength={80} required />
          </Field>
          <Field label={t("users.loginId")} hint={t("users.loginIdHint")} error={errors.loginId}>
            <input
              className="field"
              value={values.loginId}
              onChange={set("loginId")}
              autoComplete="username"
              autoCapitalize="none"
              required
            />
          </Field>
          <Field label={t("auth.displayName")} error={errors.displayName}>
            <input className="field" value={values.displayName} onChange={set("displayName")} maxLength={60} required />
          </Field>
          <Field label={t("auth.password")} hint={t("auth.passwordHint")} error={errors.password}>
            <input
              className="field"
              type="password"
              value={values.password}
              onChange={set("password")}
              autoComplete="new-password"
              required
            />
          </Field>
          <Field label={t("auth.passwordConfirm")} error={errors.confirm}>
            <input
              className="field"
              type="password"
              value={values.confirm}
              onChange={set("confirm")}
              autoComplete="new-password"
              required
            />
          </Field>
          <Field label={t("settings.defaultLocale")} full>
            <select value={uiLocale} onChange={(e) => setUiLocale(e.target.value as Locale)}>
              <option value="ja">日本語</option>
              <option value="en">English</option>
            </select>
          </Field>
        </div>
        <button type="submit" className="primary" disabled={busy}>
          <Icon name="shield" />
          {t("auth.setupButton")}
        </button>
      </form>
    </AuthCard>
  );
}

/** Invitation (/invite#token) and password reset (/reset#token). The token stays in the URL fragment, which is never sent to servers or logs. */
export function TokenForm({ locale, kind }: { locale: Locale; kind: "invite" | "reset" }) {
  const t = useMemo(() => createT(locale), [locale]);
  const [token, setToken] = useState<string | null>(null);
  const [info, setInfo] = useState<{ loginId: string; role?: string; workspaceName?: string; displayName?: string | null } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const path = kind === "invite" ? "/invitations/accept" : "/password-resets/consume";

  useEffect(() => {
    const value = window.location.hash.slice(1);
    // Remove the secret from the address bar (and from history) right away.
    history.replaceState(null, "", window.location.pathname);
    if (!value) {
      setInvalid(true);
      return;
    }
    setToken(value);
    api<{ loginId: string; role?: string; workspaceName?: string; displayName?: string | null }>("POST", path, {
      token: value,
      peek: true,
    }).then(
      (r) => {
        setInfo(r);
        setDisplayName(r.displayName ?? "");
      },
      () => setInvalid(true),
    );
  }, [path]);

  const title = kind === "invite" ? t("auth.inviteTitle") : t("auth.resetTitle");
  if (invalid) {
    return (
      <AuthCard locale={locale} title={title}>
        <Notice icon="alert" kind="warn">
          {t("auth.invalidLink")}
        </Notice>
        <a className="btnlike" href="/login">
          {t("auth.toLogin")}
        </a>
      </AuthCard>
    );
  }
  if (!info) {
    return (
      <AuthCard locale={locale} title={title}>
        <Loading label={t("auth.checking")} />
      </AuthCard>
    );
  }
  if (done) {
    return (
      <AuthCard locale={locale} title={title}>
        <Notice icon="check">{t("auth.resetDone")}</Notice>
        <a className="btnlike primary" href="/login">
          {t("auth.toLogin")}
        </a>
      </AuthCard>
    );
  }
  return (
    <AuthCard locale={locale} title={title}>
      <p className="muted">
        {kind === "invite"
          ? t("auth.inviteFor", { workspace: info.workspaceName ?? "", role: t(`roles.${info.role ?? "worker"}`), loginId: info.loginId })
          : t("auth.resetFor", { loginId: info.loginId })}
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (password !== confirm) {
            setErrors({ confirm: t("auth.mismatch") });
            return;
          }
          setBusy(true);
          setError(null);
          setErrors({});
          try {
            if (kind === "invite") {
              await api("POST", path, { token, displayName, password });
              window.location.href = "/app";
            } else {
              await api("POST", path, { token, password });
              setDone(true);
            }
          } catch (err) {
            setErrors(fieldErrors(t, err));
            setError(errorText(t, err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {error && <ErrorBox text={error} />}
        <div className="formgrid">
          <input type="text" name="username" autoComplete="username" value={info.loginId} readOnly hidden />
          {kind === "invite" && (
            <Field label={t("auth.displayName")} error={errors.displayName} full>
              <input className="field" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} required />
            </Field>
          )}
          <Field label={t("auth.password")} hint={t("auth.passwordHint")} error={errors.password}>
            <input
              className="field"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
          <Field label={t("auth.passwordConfirm")} error={errors.confirm}>
            <input
              className="field"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
          </Field>
        </div>
        <button type="submit" className="primary" disabled={busy}>
          {kind === "invite" ? t("auth.acceptButton") : t("auth.resetButton")}
        </button>
      </form>
    </AuthCard>
  );
}
