"use client";

import Link from "next/link";
import { useApp } from "@/client/app-context.tsx";
import { useResource } from "@/client/hooks.ts";
import { canAddLine } from "@/domain/permissions.ts";
import type { GroupProgress } from "@/domain/types.ts";
import { formatDate, formatNumber } from "@/i18n/index.ts";
import { Icon } from "../icons.tsx";
import { Empty, ErrorBox, errorText, Loading, Metric, PageHead, Pill, ProgressRing } from "../ui.tsx";
import { DemoGuide } from "./demo-guide.tsx";
import { LinesTable, statusPill } from "./lines-table.tsx";

export function DashboardScreen() {
  const app = useApp();
  const { t, port, current, me, base, locale, revision } = app;
  const overview = useResource(() => (current ? port.overview(current.id) : Promise.resolve(null)), [current?.id, revision, port]);
  const canAdd = current ? canAddLine(me.role, current.status) : false;

  const head = (
    <PageHead
      caps={t("dashboard.caps")}
      title={t("dashboard.title")}
      sub={t("dashboard.subtitle")}
      actions={
        canAdd ? (
          <>
            <button type="button" onClick={app.openScanner}>
              <Icon name="scan" />
              {t("dashboard.scan")}
            </button>
            <button type="button" className="primary" onClick={() => app.openEntry()}>
              <Icon name="plus" />
              {t("dashboard.add")}
            </button>
          </>
        ) : undefined
      }
    />
  );

  if (!app.sessionsLoaded) return <Loading label={t("common.loading")} />;
  if (!current) {
    return (
      <>
        {head}
        <div className="panel">
          <Empty icon="clip" title={t("dashboard.noSessionTitle")}>
            <p>{me.role === "admin" ? t("dashboard.noSessionAdmin") : t("dashboard.noSessionOther")}</p>
            {me.role === "admin" && (
              <Link className="btnlike primary" href={`${base}/sessions?new=1`}>
                <Icon name="plus" />
                {t("dashboard.createFirst")}
              </Link>
            )}
          </Empty>
        </div>
      </>
    );
  }
  if (overview.error && !overview.data) {
    return (
      <>
        {head}
        <ErrorBox text={errorText(t, overview.error)} onRetry={overview.reload} retryLabel={t("common.retry")} />
      </>
    );
  }
  const data = overview.data;
  if (!data)
    return (
      <>
        {head}
        <Loading label={t("common.loading")} />
      </>
    );
  const { stats, session, recent } = data;
  // Compare with the local calendar date (toISOString() would use UTC and be a day off in e.g. Japan before 09:00).
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const overdue = session.status === "active" && session.dueDate !== null && session.dueDate < today;

  return (
    <>
      {head}
      {port.mode === "demo" && <DemoGuide stats={stats} session={session} />}
      <section className="hero" aria-labelledby="hero-title">
        <div>
          <div className="caps accent">{t("dashboard.currentSession")}</div>
          <div className="hero-title">
            <h2 id="hero-title">{session.name}</h2>
            {statusPill(t, session.status)}
            {overdue && <Pill kind="warn">{t("status.overdue")}</Pill>}
          </div>
          <p>{t("dashboard.heroText")}</p>
          <div className="hero-meta">
            <span>
              <Icon name="cal" />
              {session.dueDate ? t("dashboard.due", { date: formatDate(locale, session.dueDate) }) : t("dashboard.noDue")}
            </span>
            <span>
              <Icon name="users" />
              {port.mode === "demo" ? t("dashboard.demo") : t("dashboard.shared")}
            </span>
            <Link className="linkbtn" href={`${base}/sessions`}>
              {t("dashboard.sessionDetails")} <Icon name="arrow" />
            </Link>
          </div>
        </div>
        <div className="progress-wrap">
          {stats.progressPercent === null ? (
            <div className="noprogress" data-testid="no-progress">
              <b>{t("dashboard.noTargets")}</b>
              <div>{t("dashboard.noTargetsHint")}</div>
            </div>
          ) : (
            <>
              <ProgressRing percent={stats.progressPercent} label={t("dashboard.progressLabel")} />
              <div>
                <div className="caps">{t("dashboard.progress")}</div>
                <b className="progress-count" data-testid="planned-progress">
                  {stats.plannedCounted} / {stats.plannedTotal}
                </b>
                <div className="muted tiny">{t("dashboard.plannedCounted")}</div>
              </div>
            </>
          )}
        </div>
      </section>
      <div className="metrics">
        <Metric label={t("dashboard.metricTotal")} value={stats.total} sub={t("dashboard.metricTotalSub")} icon="box" />
        <Metric label={t("dashboard.metricCounted")} value={stats.counted} sub={t("dashboard.metricCountedSub")} icon="check" />
        <Metric label={t("dashboard.metricPending")} value={stats.pending} sub={t("dashboard.metricPendingSub")} icon="clock" warn />
        <Metric
          label={t("dashboard.metricDuplicates")}
          value={stats.duplicateGroups}
          sub={t("dashboard.metricDuplicatesSub")}
          icon="layers"
          warn
        />
      </div>
      <div className="columns">
        <div className="panel">
          <div className="panelhead">
            <div>
              <h3>{t("dashboard.recent")}</h3>
              <p>{t("dashboard.recentSub")}</p>
            </div>
            <Link className="btnlike small" href={`${base}/count`}>
              <Icon name="arrow" />
              {t("dashboard.seeAll")}
            </Link>
          </div>
          {recent.length === 0 ? <Empty title={t("count.emptyAll")} /> : <LinesTable lines={recent} short />}
          <div className="sub">
            <span>{t("dashboard.recentFooter", { n: recent.length, total: formatNumber(locale, stats.total) })}</span>
            <Link className="linkbtn" href={`${base}/count?state=pending`}>
              {t("dashboard.pendingOnly")} <Icon name="arrow" />
            </Link>
          </div>
        </div>
        <div className="stack">
          <GroupPanel title={t("dashboard.byCategory")} groups={stats.byCategory} emptyKey="dashboard.noCategory" />
          <div className="panel">
            <div className="panelhead">
              <div>
                <h3>{t("dashboard.attention")}</h3>
                <p>{t("dashboard.attentionSub")}</p>
              </div>
            </div>
            <div className="alertlist">
              {stats.pending > 0 && (
                <div className="alertrow">
                  <Icon name="clock" />
                  <div>
                    <b>{t("dashboard.pendingAlert", { n: stats.pending })}</b>
                    <small>{t("dashboard.pendingAlertSub")}</small>
                  </div>
                  <Link className="btnlike small" href={`${base}/count?state=pending`}>
                    {t("dashboard.check")}
                  </Link>
                </div>
              )}
              {stats.unreviewedDuplicateGroups > 0 && (
                <div className="alertrow">
                  <Icon name="layers" />
                  <div>
                    <b>{t("dashboard.dupAlert", { n: stats.unreviewedDuplicateGroups })}</b>
                    <small>{t("dashboard.dupAlertSub")}</small>
                  </div>
                  <Link className="btnlike small" href={`${base}/duplicates`}>
                    {t("dashboard.check")}
                  </Link>
                </div>
              )}
              {stats.pending === 0 && stats.unreviewedDuplicateGroups === 0 && (
                <div className="alertrow ok">
                  <Icon name="check" />
                  <div>
                    <b>{t("dashboard.allClear")}</b>
                    <small>{t("dashboard.allClearSub")}</small>
                  </div>
                </div>
              )}
            </div>
          </div>
          <GroupPanel title={t("dashboard.byLocation")} groups={stats.byLocation} emptyKey="dashboard.noLocation" />
        </div>
      </div>
    </>
  );
}

function GroupPanel({ title, groups, emptyKey }: { title: string; groups: GroupProgress[]; emptyKey: string }) {
  const { t } = useApp();
  return (
    <div className="panel">
      <div className="panelhead">
        <div>
          <h3>{title}</h3>
          <p>{t("dashboard.byGroupSub")}</p>
        </div>
      </div>
      <div className="catlist">
        {groups.length === 0 && <p className="muted tiny">{t("dashboard.emptyGroups")}</p>}
        {groups.slice(0, 8).map((g) => (
          <div className="cat" key={g.key || "_"}>
            <div className="catlabel">
              <span>{g.key || t(emptyKey)}</span>
              <span className="mono muted">
                {g.counted} / {g.total}
              </span>
            </div>
            <div
              className="track"
              role="progressbar"
              aria-label={g.key || t(emptyKey)}
              aria-valuemin={0}
              aria-valuemax={g.total}
              aria-valuenow={g.counted}
            >
              <div style={{ width: `${g.total ? (g.counted / g.total) * 100 : 0}%` }} />
            </div>
          </div>
        ))}
        {groups.length > 8 && <p className="muted tiny">{t("common.andMore", { n: groups.length - 8 })}</p>}
      </div>
    </div>
  );
}
