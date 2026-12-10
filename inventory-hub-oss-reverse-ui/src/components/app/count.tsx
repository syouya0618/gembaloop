"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useApp } from "@/client/app-context.tsx";
import { useDebounced, useResource } from "@/client/hooks.ts";
import { canAddLine, canRestoreLine } from "@/domain/permissions.ts";
import type { LineStateFilter } from "@/domain/types.ts";
import { formatDateTime } from "@/i18n/index.ts";
import { Icon } from "../icons.tsx";
import { Empty, ErrorBox, errorText, Loading, Notice, PageHead, useToast } from "../ui.tsx";
import { LinesTable, QuantityCell } from "./lines-table.tsx";

const NONE = "__none__";

export function CountScreen() {
  const app = useApp();
  const { t, port, current, me, revision, locale } = app;
  const toast = useToast();
  const params = useSearchParams();
  const [category, setCategory] = useState<string>("");
  const [location, setLocation] = useState<string>("");
  const [state, setState] = useState<LineStateFilter>((params.get("state") as LineStateFilter) || "all");
  const [q, setQ] = useState(params.get("q") ?? "");
  const [page, setPage] = useState(1);
  const [showDeleted, setShowDeleted] = useState(false);
  const query = useDebounced(q, 250);
  // biome-ignore lint/correctness/useExhaustiveDependencies: any filter change must send the user back to page 1
  useEffect(() => setPage(1), [category, location, state, query, current?.id]);

  const masters = useResource(() => Promise.all([port.masters("categories", false), port.masters("locations", false)]), [port]);
  const lines = useResource(
    () =>
      current
        ? port.listLines(current.id, {
            q: query || undefined,
            category: category || undefined,
            location: location || undefined,
            state,
            page,
            pageSize: 50,
          })
        : Promise.resolve(null),
    [current?.id, query, category, location, state, page, revision, port],
  );
  const deleted = useResource(
    () => (current && showDeleted ? port.listDeletedLines(current.id) : Promise.resolve([])),
    [current?.id, showDeleted, revision, port],
  );

  if (!app.sessionsLoaded) return <Loading label={t("common.loading")} />;
  const canAdd = current ? canAddLine(me.role, current.status) : false;
  const head = (
    <PageHead
      caps={t("count.caps")}
      title={t("count.title")}
      sub={t("count.subtitle")}
      actions={
        canAdd ? (
          <>
            <button type="button" onClick={app.openScanner}>
              <Icon name="scan" />
              {t("dashboard.scan")}
            </button>
            <button type="button" className="primary" onClick={() => app.openEntry()}>
              <Icon name="plus" />
              {t("count.newEntry")}
            </button>
          </>
        ) : undefined
      }
    />
  );
  if (!current) {
    return (
      <>
        {head}
        <div className="panel">
          <Empty icon="clip" title={t("dashboard.noSessionTitle")}>
            <p>{me.role === "admin" ? t("dashboard.noSessionAdmin") : t("dashboard.noSessionOther")}</p>
          </Empty>
        </div>
      </>
    );
  }
  const [categories, locations] = masters.data ?? [[], []];
  const data = lines.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = Boolean(query || category || location || state !== "all");

  return (
    <>
      {head}
      <div className="notice">
        <Icon name="clip" />
        <div>
          <b>{current.name}</b>　
          {t("count.notice", { status: t(`status.${current.status}`), counted: current.countedCount, total: current.lineCount })}
          <br />
          {t("count.noticeZero")}
        </div>
      </div>
      {!canAdd && (
        <Notice icon="lock" kind="warn">
          {me.role === "viewer"
            ? t("count.readOnlyViewer")
            : current.status === "exported"
              ? t("count.readOnlyExported")
              : t("count.readOnlyClosed")}
        </Notice>
      )}
      {showDeleted ? (
        <div className="panel">
          <div className="panelhead">
            <h2>{t("count.deletedTitle")}</h2>
            <button type="button" className="small" onClick={() => setShowDeleted(false)}>
              <Icon name="arrow" />
              {t("count.backToLines")}
            </button>
          </div>
          {deleted.loading && !deleted.data ? (
            <Loading label={t("common.loading")} />
          ) : (deleted.data ?? []).length === 0 ? (
            <Empty title={t("count.deletedEmpty")} />
          ) : (
            <div className="tablewrap mobilecards">
              <table>
                <caption className="sr-only">{t("count.deletedTitle")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("count.colItem")}</th>
                    <th scope="col">{t("count.colLocation")}</th>
                    <th scope="col">{t("count.colQuantity")}</th>
                    <th scope="col">{t("count.colUpdated")}</th>
                    <th scope="col">
                      <span className="sr-only">{t("common.restore")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(deleted.data ?? []).map((line) => (
                    <tr key={line.id}>
                      <td>
                        <span className="itemname">{line.name}</span>
                        <span className="sku">{line.sku}</span>
                      </td>
                      <td data-label={t("count.colLocation")} className="mono">
                        {line.location ?? "—"}
                      </td>
                      <td data-label={t("count.colQuantity")}>
                        <QuantityCell line={line} />
                      </td>
                      <td data-label={t("count.colUpdated")} className="muted">
                        {t("count.deletedBy", { name: line.deletedByName ?? "—", time: formatDateTime(locale, line.deletedAt) })}
                      </td>
                      <td className="rowactions">
                        {canRestoreLine(me.role, current.status, line.deletedById, me.id) && (
                          <button
                            type="button"
                            className="small"
                            onClick={async () => {
                              try {
                                await port.restoreLine(line.id);
                                toast(t("entry.restored"));
                                app.bump();
                              } catch (err) {
                                toast(errorText(t, err), "error");
                              }
                            }}
                          >
                            <Icon name="refresh" />
                            {t("common.restore")}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="panel">
          <div className="tabs" role="tablist" aria-label={t("count.colCategory")}>
            {[{ id: "", name: t("common.all") }, ...categories, { id: NONE, name: t("dashboard.noCategory") }].map((c) => {
              const value = c.id === "" ? "" : c.id === NONE ? NONE : c.name;
              return (
                <button
                  key={c.id || "all"}
                  type="button"
                  role="tab"
                  aria-selected={category === value}
                  className={`tab ${category === value ? "on" : ""}`}
                  onClick={() => setCategory(value)}
                >
                  {c.name}
                </button>
              );
            })}
          </div>
          <div className="filters">
            <label className="search">
              <Icon name="search" />
              <input
                type="search"
                value={q}
                placeholder={t("count.searchPlaceholder")}
                aria-label={t("count.searchLabel")}
                onChange={(e) => setQ(e.target.value)}
              />
            </label>
            <select aria-label={t("count.locationLabel")} value={location} onChange={(e) => setLocation(e.target.value)}>
              <option value="">{t("count.allLocations")}</option>
              {locations.map((l) => (
                <option key={l.id} value={l.name}>
                  {l.name}
                </option>
              ))}
              <option value={NONE}>{t("dashboard.noLocation")}</option>
            </select>
            <select aria-label={t("count.stateLabel")} value={state} onChange={(e) => setState(e.target.value as LineStateFilter)}>
              <option value="all">{t("count.allStates")}</option>
              <option value="pending">{t("count.statePending")}</option>
              <option value="counted">{t("count.stateCounted")}</option>
            </select>
          </div>
          {lines.error && !data ? (
            <ErrorBox text={errorText(t, lines.error)} onRetry={lines.reload} retryLabel={t("common.retry")} />
          ) : !data ? (
            <Loading label={t("common.loading")} />
          ) : data.items.length === 0 ? (
            <Empty title={filtered ? t("count.empty") : t("count.emptyAll")}>
              {filtered && (
                <button
                  type="button"
                  onClick={() => {
                    setQ("");
                    setCategory("");
                    setLocation("");
                    setState("all");
                  }}
                >
                  {t("count.clearFilters")}
                </button>
              )}
            </Empty>
          ) : (
            <LinesTable lines={data.items} caption={t("count.caption")} />
          )}
          <div className="sub">
            <span role="status" aria-live="polite" data-testid="result-count">
              {data ? t("count.resultCount", { shown: data.items.length, total: data.total }) : ""}
            </span>
            <div className="pager">
              {pages > 1 && (
                <>
                  <button type="button" className="small" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    {t("common.prev")}
                  </button>
                  <span className="mono">{t("common.pageOf", { page, pages })}</span>
                  <button type="button" className="small" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                    {t("common.next")}
                  </button>
                </>
              )}
              <button type="button" className="small ghost" onClick={() => setShowDeleted(true)}>
                <Icon name="trash" />
                {t("count.showDeleted")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
