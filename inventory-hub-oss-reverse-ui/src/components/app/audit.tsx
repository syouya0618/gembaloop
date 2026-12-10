"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/client/app-context.tsx";
import type { AuditEntry } from "@/domain/api.ts";
import { formatDateTime } from "@/i18n/index.ts";
import { Icon } from "../icons.tsx";
import { Empty, ErrorBox, errorText, Loading, Notice, PageHead } from "../ui.tsx";

const FILTERS = [
  "",
  "auth.",
  "session.",
  "line.",
  "export.",
  "import.",
  "master.",
  "item.",
  "user.",
  "duplicate.",
  "backup.",
  "workspace.",
];

export function AuditScreen() {
  const { t, port, me, locale } = useApp();
  const [items, setItems] = useState<AuditEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verification, setVerification] = useState<{ checked: number; firstBrokenSeq: string | null } | null>(null);

  useEffect(() => {
    if (me.role !== "admin") return;
    setItems(null);
    setError(null);
    port.audit({ action: filter || null }).then(
      (r) => {
        setItems(r.items);
        setNext(r.nextBefore);
      },
      (err: unknown) => {
        setError(errorText(t, err));
        setItems([]); // stop the spinner; the error box explains what happened
      },
    );
  }, [filter, port, me.role, t]);

  if (me.role !== "admin") {
    return (
      <>
        <PageHead caps={t("audit.caps")} title={t("audit.title")} sub={t("audit.subtitle")} />
        <Notice icon="lock">{t("errors.forbidden")}</Notice>
      </>
    );
  }
  return (
    <>
      <PageHead
        caps={t("audit.caps")}
        title={t("audit.title")}
        sub={t("audit.subtitle")}
        actions={
          port.mode === "live" ? (
            <button
              type="button"
              onClick={async () => {
                setError(null);
                try {
                  setVerification(await port.verifyAudit());
                } catch (err) {
                  setError(errorText(t, err));
                }
              }}
            >
              <Icon name="shield" />
              {t("audit.verify")}
            </button>
          ) : undefined
        }
      />
      {port.mode === "demo" && <Notice icon="history">{t("audit.demo")}</Notice>}
      {verification && (
        <Notice icon={verification.firstBrokenSeq ? "alert" : "check"} kind={verification.firstBrokenSeq ? "danger" : ""}>
          <span data-testid="audit-verification">
            {verification.firstBrokenSeq
              ? t("audit.verifyBroken", { seq: verification.firstBrokenSeq })
              : t("audit.verifyOk", { n: verification.checked })}
          </span>
        </Notice>
      )}
      {error && <ErrorBox text={error} />}
      <div className="panel">
        <div className="filters">
          <select aria-label={t("audit.filter")} value={filter} onChange={(e) => setFilter(e.target.value)}>
            {FILTERS.map((f) => (
              <option key={f || "all"} value={f}>
                {f ? t(`audit.filter_${f.replace(".", "")}`) : t("common.all")}
              </option>
            ))}
          </select>
        </div>
        {!items ? (
          <Loading label={t("common.loading")} />
        ) : items.length === 0 ? (
          <Empty icon="history" title={t("audit.empty")} />
        ) : (
          <div className="tablewrap mobilecards">
            <table>
              <caption className="sr-only">{t("audit.title")}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("audit.colWhen")}</th>
                  <th scope="col">{t("audit.colWho")}</th>
                  <th scope="col">{t("audit.colAction")}</th>
                  <th scope="col">{t("audit.colTarget")}</th>
                  <th scope="col">{t("audit.colDetails")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.id}>
                    <td className="mono">{formatDateTime(locale, e.occurredAt)}</td>
                    <td data-label={t("audit.colWho")}>
                      {e.actorLabel ?? "—"}
                      {e.actorRole && <span className="muted tiny"> · {t(`roles.${e.actorRole}`)}</span>}
                    </td>
                    <td data-label={t("audit.colAction")} className="mono">
                      {e.action}
                    </td>
                    <td data-label={t("audit.colTarget")} className="mono muted tiny">
                      {e.targetType ?? ""} {e.targetId ? e.targetId.slice(0, 12) : ""}
                    </td>
                    <td data-label={t("audit.colDetails")}>
                      <code className="tiny" style={{ wordBreak: "break-all" }}>
                        {JSON.stringify(e.details).slice(0, 240)}
                      </code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {next && (
          <div className="sub">
            <button
              type="button"
              className="small"
              onClick={async () => {
                try {
                  const r = await port.audit({ before: next, action: filter || null });
                  setItems((prev) => [...(prev ?? []), ...r.items]);
                  setNext(r.nextBefore);
                } catch (err) {
                  setError(errorText(t, err));
                }
              }}
            >
              {t("audit.more")}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
