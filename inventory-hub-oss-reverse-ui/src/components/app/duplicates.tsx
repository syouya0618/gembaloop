"use client";

import { useState } from "react";
import { useApp } from "@/client/app-context.tsx";
import { useResource } from "@/client/hooks.ts";
import type { DuplicateGroup } from "@/domain/api.ts";
import { canReviewDuplicates } from "@/domain/permissions.ts";
import { formatDateTime, formatNumber } from "@/i18n/index.ts";
import { Icon } from "../icons.tsx";
import { Empty, ErrorBox, errorText, Loading, Notice, PageHead, Pill, useToast } from "../ui.tsx";
import { QuantityCell, StatePill } from "./lines-table.tsx";

export function DuplicatesScreen() {
  const app = useApp();
  const { t, port, current, revision } = app;
  const groups = useResource(() => (current ? port.duplicates(current.id) : Promise.resolve([])), [current?.id, revision, port]);
  if (!app.sessionsLoaded) return <Loading label={t("common.loading")} />;
  return (
    <>
      <PageHead caps={t("duplicates.caps")} title={t("duplicates.title")} sub={t("duplicates.subtitle")} />
      <Notice icon="alert">
        <b>{t("duplicates.noticeTitle")}</b>
        <br />
        {t("duplicates.noticeBody")}
      </Notice>
      {!current ? (
        <div className="panel">
          <Empty icon="clip" title={t("dashboard.noSessionTitle")} />
        </div>
      ) : groups.error && !groups.data ? (
        <ErrorBox text={errorText(t, groups.error)} onRetry={groups.reload} retryLabel={t("common.retry")} />
      ) : !groups.data ? (
        <Loading label={t("common.loading")} />
      ) : groups.data.length === 0 ? (
        <div className="panel">
          <Empty icon="check" title={t("duplicates.none")} />
        </div>
      ) : (
        groups.data.map((g) => <GroupPanel key={g.skuKey} group={g} onChanged={groups.reload} />)
      )}
    </>
  );
}

function GroupPanel({ group, onChanged }: { group: DuplicateGroup; onChanged: () => void }) {
  const app = useApp();
  const { t, port, current, me, locale } = app;
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const canReview = current ? canReviewDuplicates(me.role, current.status) : false;
  return (
    <section className="panel" style={{ marginBottom: 14 }} data-testid="duplicate-group" data-sku={group.sku} aria-label={group.sku}>
      <div className="panelhead">
        <div>
          <h3 className="mono">
            {group.sku} · {group.name}
          </h3>
          <p>
            {t("duplicates.lines", { n: group.lines.length, total: formatNumber(locale, group.countedTotal) })} ·{" "}
            {group.spansLocations ? t("duplicates.spans") : t("duplicates.same")}
          </p>
        </div>
        {group.reviewed ? <Pill kind="ok">{t("duplicates.reviewed")}</Pill> : <Pill kind="warn">{t("duplicates.candidate")}</Pill>}
      </div>
      <div className="tablewrap mobilecards">
        <table>
          <caption className="sr-only">{group.sku}</caption>
          <thead>
            <tr>
              <th scope="col">{t("count.colItem")}</th>
              <th scope="col">{t("count.colCategory")}</th>
              <th scope="col">{t("count.colLocation")}</th>
              <th scope="col">{t("count.colQuantity")}</th>
              <th scope="col">{t("count.colState")}</th>
              <th scope="col">{t("duplicates.recordedBy")}</th>
              <th scope="col">
                <span className="sr-only">{t("duplicates.openLine")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {group.lines.map((line) => (
              <tr key={line.id}>
                <td>
                  <span className="itemname">{line.name}</span>
                  <span className="sku">{line.sku}</span>
                </td>
                <td data-label={t("count.colCategory")}>{line.category ?? "—"}</td>
                <td data-label={t("count.colLocation")} className="mono">
                  {line.location ?? "—"}
                </td>
                <td data-label={t("count.colQuantity")}>
                  <QuantityCell line={line} />
                </td>
                <td data-label={t("count.colState")}>
                  <StatePill line={line} />
                </td>
                <td data-label={t("duplicates.recordedBy")}>{line.countedByName ?? line.createdByName ?? "—"}</td>
                <td className="rowactions">
                  <button type="button" className="linkbtn" onClick={() => app.openEntry({ line })}>
                    <Icon name="arrow" />
                    {t("duplicates.openLine")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sub">
        {group.reviewed ? (
          <span>
            <Icon name="check" />{" "}
            {t("duplicates.reviewedBy", { name: group.reviewedByName ?? "—", time: formatDateTime(locale, group.reviewedAt) })}
            {group.reviewNote && ` — ${group.reviewNote}`}
          </span>
        ) : canReview ? (
          <form
            className="actions"
            style={{ width: "100%" }}
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await port.reviewDuplicate((current as { id: string }).id, {
                  skuKey: group.skuKey,
                  signature: group.signature,
                  note: note.trim() || null,
                });
                toast(t("duplicates.reviewDone"));
                app.bump();
                onChanged();
              } catch (err) {
                toast(errorText(t, err), "error");
                onChanged();
              } finally {
                setBusy(false);
              }
            }}
          >
            <input
              className="field"
              style={{ flex: 1, minWidth: 180 }}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("duplicates.reviewNote")}
              aria-label={t("duplicates.reviewNote")}
              maxLength={500}
            />
            <button type="submit" className="primary" disabled={busy}>
              <Icon name="check" />
              {t("duplicates.markReviewed")}
            </button>
          </form>
        ) : (
          <span />
        )}
      </div>
    </section>
  );
}
