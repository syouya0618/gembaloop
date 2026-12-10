"use client";

import { useApp } from "@/client/app-context.tsx";
import type { CountLine } from "@/domain/api.ts";
import { canEditLine } from "@/domain/permissions.ts";
import type { SessionStatus } from "@/domain/types.ts";
import { formatNumber, formatTime, type TFunction } from "@/i18n/index.ts";
import { Icon } from "../icons.tsx";
import { Pill } from "../ui.tsx";

export function statusPill(t: TFunction, status: SessionStatus) {
  return <Pill kind={status === "active" ? "ok" : status === "closed" ? "warn" : ""}>{t(`status.${status}`)}</Pill>;
}

export function QuantityCell({ line }: { line: CountLine }) {
  const { locale } = useApp();
  return (
    <>
      <span className={`qty ${line.quantity === null ? "muted" : ""}`}>
        {line.quantity === null ? "—" : formatNumber(locale, line.quantity)}
      </span>{" "}
      <span className="muted tiny">{line.unit}</span>
    </>
  );
}

export function StatePill({ line }: { line: CountLine }) {
  const { t } = useApp();
  return line.quantity === null ? <Pill kind="warn">{t("status.pending")}</Pill> : <Pill kind="ok">{t("status.counted")}</Pill>;
}

/** Desktop: a table. Phones (≤650px): every row becomes a card (CSS only, no horizontal scrolling). */
export function LinesTable({ lines, short = false, caption }: { lines: CountLine[]; short?: boolean; caption?: string }) {
  const app = useApp();
  const { t, me, current, locale } = app;
  const editable = current ? canEditLine(me.role, current.status) : false;
  return (
    <div className="tablewrap mobilecards">
      <table>
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            <th scope="col">{t("count.colItem")}</th>
            {!short && <th scope="col">{t("count.colCategory")}</th>}
            <th scope="col">{t("count.colLocation")}</th>
            <th scope="col">{t("count.colQuantity")}</th>
            <th scope="col">{t("count.colState")}</th>
            {!short && <th scope="col">{t("count.colUpdated")}</th>}
            <th scope="col">
              <span className="sr-only">{t("common.edit")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id} data-testid="line-row" data-sku={line.sku}>
              <td>
                <span className="itemname">{line.name}</span>
                <span className="sku">{line.sku}</span>
              </td>
              {!short && <td data-label={t("count.colCategory")}>{line.category ?? "—"}</td>}
              <td data-label={t("count.colLocation")} className="mono">
                {line.location ?? "—"}
              </td>
              <td data-label={t("count.colQuantity")}>
                <QuantityCell line={line} />
              </td>
              <td data-label={t("count.colState")}>
                <StatePill line={line} />
              </td>
              {!short && (
                <td data-label={t("count.colUpdated")} className="mono muted">
                  {line.quantity === null ? "—" : formatTime(locale, line.countedAt ?? line.updatedAt)}
                </td>
              )}
              <td className="rowactions">
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => app.openEntry({ line })}
                  aria-label={`${editable ? t("common.edit") : t("common.details")}: ${line.sku} ${line.name} ${line.location ?? ""}`}
                >
                  <Icon name={editable ? "edit" : "arrow"} />
                  {editable ? t("common.edit") : t("common.details")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
