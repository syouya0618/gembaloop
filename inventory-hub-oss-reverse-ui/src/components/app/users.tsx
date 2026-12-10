"use client";

import { useState } from "react";
import { useApp } from "@/client/app-context.tsx";
import { useResource } from "@/client/hooks.ts";
import type { UserEntry } from "@/domain/api.ts";
import type { Role } from "@/domain/types.ts";
import { formatDateTime } from "@/i18n/index.ts";
import { Icon } from "../icons.tsx";
import { CopyField, Dialog, Empty, ErrorBox, errorText, Field, fieldErrors, Loading, Notice, PageHead, Pill, useToast } from "../ui.tsx";

export function UsersScreen() {
  const app = useApp();
  const { t, port, me, locale } = app;
  const toast = useToast();
  const data = useResource(() => (me.role === "admin" && port.mode === "live" ? port.users() : Promise.resolve(null)), [port, me.role]);
  const [inviting, setInviting] = useState(false);
  const [link, setLink] = useState<{ title: string; url: string; hint: string; localHost: string | null } | null>(null);
  // Links must be opened on other devices: prefer PUBLIC_ORIGIN, and warn when the admin is on localhost.
  const linkTo = (path: string) => {
    const origin = app.publicOrigin ?? location.origin;
    const localHost = !app.publicOrigin && /^(localhost|127\.|\[::1\])/.test(location.hostname) ? location.host : null;
    return { url: `${origin}${path}`, localHost };
  };
  const [error, setError] = useState<string | null>(null);

  if (me.role !== "admin" || port.mode !== "live") {
    return (
      <>
        <PageHead caps={t("users.caps")} title={t("users.title")} sub={t("users.subtitle")} />
        <Notice icon="lock">{port.mode === "demo" ? t("settings.demoOnly") : t("errors.forbidden")}</Notice>
      </>
    );
  }

  const update = async (user: UserEntry, change: { role?: Role; status?: "active" | "disabled" }) => {
    setError(null);
    try {
      await port.updateUser(user.id, {
        role: change.role ?? user.role,
        status: change.status ?? user.status,
        expectedVersion: user.version,
      });
      toast(t("users.saved"));
    } catch (err) {
      setError(errorText(t, err));
    }
    data.reload();
  };

  return (
    <>
      <PageHead
        caps={t("users.caps")}
        title={t("users.title")}
        sub={t("users.subtitle")}
        actions={
          <button type="button" className="primary" onClick={() => setInviting(true)}>
            <Icon name="plus" />
            {t("users.invite")}
          </button>
        }
      />
      <div className="panel">
        <div className="panelhead">
          <h2>{t("users.roleHelpTitle")}</h2>
        </div>
        <div className="panelbody">
          <dl className="kv">
            {(["admin", "worker", "viewer"] as const).map((r) => (
              <div key={r} style={{ display: "contents" }}>
                <dt>{t(`roles.${r}`)}</dt>
                <dd>{t(`roles.${r}Help`)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      {error && <ErrorBox text={error} />}
      <div className="panel" style={{ marginTop: 14 }}>
        <div className="panelhead">
          <h2>{t("users.title")}</h2>
        </div>
        {!data.data ? (
          data.error ? (
            <ErrorBox text={errorText(t, data.error)} onRetry={data.reload} retryLabel={t("common.retry")} />
          ) : (
            <Loading label={t("common.loading")} />
          )
        ) : (
          <div className="tablewrap mobilecards">
            <table>
              <caption className="sr-only">{t("users.title")}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("users.loginId")}</th>
                  <th scope="col">{t("users.role")}</th>
                  <th scope="col">{t("users.status")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("common.edit")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.data.users.map((u) => {
                  const self = u.id === me.id;
                  return (
                    <tr key={u.id} data-testid="user-row" data-login={u.loginId}>
                      <td>
                        <span className="itemname">
                          {u.displayName} {self && <span className="muted">{t("users.you")}</span>}
                        </span>
                        <span className="sku">{u.loginId}</span>
                      </td>
                      <td data-label={t("users.role")}>
                        <select
                          value={u.role}
                          disabled={self}
                          aria-label={`${t("users.role")}: ${u.loginId}`}
                          onChange={(e) => void update(u, { role: e.target.value as Role })}
                        >
                          {(["admin", "worker", "viewer"] as const).map((r) => (
                            <option key={r} value={r}>
                              {t(`roles.${r}`)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td data-label={t("users.status")}>
                        {u.status === "active" ? (
                          <Pill kind="ok">{t("users.statusActive")}</Pill>
                        ) : (
                          <Pill kind="danger">{t("users.statusDisabled")}</Pill>
                        )}
                      </td>
                      <td className="rowactions">
                        {!self && (
                          <>
                            <button
                              type="button"
                              className="small"
                              onClick={() => void update(u, { status: u.status === "active" ? "disabled" : "active" })}
                            >
                              {u.status === "active" ? t("users.disable") : t("users.enable")}
                            </button>
                            {u.status === "active" && (
                              <button
                                type="button"
                                className="small"
                                onClick={async () => {
                                  try {
                                    const r = await port.createPasswordReset(u.id);
                                    setLink({
                                      title: t("users.resetLinkTitle"),
                                      hint: t("users.resetHint"),
                                      ...linkTo(`/reset#${r.token}`),
                                    });
                                  } catch (err) {
                                    setError(errorText(t, err));
                                  }
                                }}
                              >
                                <Icon name="lock" />
                                {t("users.resetLink")}
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="panel" style={{ marginTop: 14 }}>
        <div className="panelhead">
          <h2>{t("users.pending")}</h2>
        </div>
        {data.data && data.data.invitations.length === 0 && <Empty icon="users" title={t("users.noInvites")} />}
        {data.data?.invitations.map((inv) => (
          <div className="sessionrow" key={inv.id}>
            <div>
              <h3 className="mono">{inv.loginId}</h3>
              <small>{t("users.pendingMeta", { role: t(`roles.${inv.role}`), date: formatDateTime(locale, inv.expiresAt) })}</small>
            </div>
            <button
              type="button"
              className="small"
              onClick={async () => {
                try {
                  await port.revokeInvitation(inv.id);
                  toast(t("users.revoked"));
                } catch (err) {
                  setError(errorText(t, err));
                }
                data.reload();
              }}
            >
              {t("users.revoke")}
            </button>
          </div>
        ))}
      </div>
      {inviting && (
        <InviteDialog
          onClose={() => setInviting(false)}
          onCreated={(token) => {
            setInviting(false);
            setLink({ title: t("users.inviteLink"), hint: t("users.inviteLinkHint"), ...linkTo(`/invite#${token}`) });
            data.reload();
          }}
        />
      )}
      {link && (
        <Dialog open title={link.title} onClose={() => setLink(null)} closeLabel={t("common.close")}>
          <Notice icon="shield" kind="warn">
            {link.hint}
          </Notice>
          {link.localHost && (
            <Notice icon="alert" kind="danger">
              {t("users.localLinkWarning", { host: link.localHost })}
            </Notice>
          )}
          <CopyField value={link.url} label={link.title} copyLabel={t("common.copy")} copiedLabel={t("common.copied")} />
        </Dialog>
      )}
    </>
  );
}

function InviteDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (token: string) => void }) {
  const { t, port } = useApp();
  const [loginId, setLoginId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<Role>("worker");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <Dialog
      open
      title={t("users.invite")}
      onClose={onClose}
      closeLabel={t("common.close")}
      footer={
        <>
          <button type="button" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || loginId.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const r = await port.createInvitation({
                  loginId: loginId.trim().toLowerCase(),
                  displayName: displayName.trim() || null,
                  role,
                });
                onCreated(r.token);
              } catch (err) {
                setErrors(fieldErrors(t, err));
                setError(errorText(t, err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Icon name="link" />
            {t("users.invite")}
          </button>
        </>
      }
    >
      {error && <ErrorBox text={error} />}
      <div className="formgrid">
        <Field
          label={t("users.loginId")}
          required
          requiredLabel={t("common.required")}
          hint={t("users.loginIdHint")}
          error={errors.loginId}
          full
        >
          <input
            className="field mono"
            value={loginId}
            onChange={(e) => setLoginId(e.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            maxLength={64}
          />
        </Field>
        <Field label={t("users.displayName")} error={errors.displayName}>
          <input className="field" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} />
        </Field>
        <Field label={t("users.role")}>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(["worker", "viewer", "admin"] as const).map((r) => (
              <option key={r} value={r}>
                {t(`roles.${r}`)}
              </option>
            ))}
          </select>
          <span className="fieldhint">{t(`roles.${role}Help`)}</span>
        </Field>
      </div>
    </Dialog>
  );
}
