'use client';

import { AlertTriangle, Camera, CheckCircle2, ChevronRight, CircleDashed, ClipboardCheck, Clock, Repeat, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { OpOutput } from '@/core/ops';
import { A, useApp, useOp, usePrefs, useRoute } from '../app';
import { FloorMapView, MapLegend } from '../floor-map';
import { fmtDateTime, fmtDay } from '../labels';
import { Badge, Card, cx, Empty, Meter, OverdueBadge, QueryView, StatusBadge, ZoneStateBadge } from '../ui';
import { TaskRow } from './tasks';

type Home = OpOutput<'home.summary'>;

function Kpi({ icon, label, value, unit, tone, to, children }: { icon: ReactNode; label: string; value: ReactNode; unit?: string; tone?: 'ok' | 'warn' | 'danger'; to?: string; children?: ReactNode }) {
  const body = (
    <div className="card flex h-full items-start gap-3 p-4">
      <span className={cx('mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full', tone === 'danger' ? 'bg-danger-soft text-danger' : tone === 'warn' ? 'bg-warn-soft text-warn' : 'bg-ok-soft text-ok')}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-muted">{label}</p>
        <p className="text-3xl font-extrabold leading-tight tabular-nums">
          {value}
          {unit && <span className="ml-1 text-base font-bold">{unit}</span>}
        </p>
        {children}
      </div>
    </div>
  );
  return to ? (
    <A to={to} className="block rounded-[10px]">
      {body}
    </A>
  ) : (
    body
  );
}

function MapPanel({ home }: { home: Home }) {
  const { t, locale } = usePrefs();
  const route = useRoute();
  const [mapId, setMapId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const map = home.maps.find((m) => m.id === mapId) ?? home.maps[0];
  const zone = home.zones.find((z) => z.id === selected);
  return (
    <Card
      title={t('フロアマップ', 'Floor map')}
      actions={
        <>
          {home.maps.length > 1 && (
            <select className="input !min-h-9 !w-auto !py-0 text-sm" aria-label={t('表示するマップ', 'Map')} value={map?.id ?? ''} onChange={(e) => setMapId(e.target.value)}>
              {home.maps.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
          <A to="/map" className="btn btn-sm">
            {t('マップを開く', 'Open map')}
          </A>
        </>
      }
    >
      {!map ? (
        <Empty title={t('フロアマップがまだありません', 'No floor map yet')} hint={t('「フロアマップ」から背景画像なしでも区画を描いて作成できます。', 'Create one under “Floor map”: you can draw zones even without a background image.')} />
      ) : (
        <div className="space-y-3">
          <FloorMapView map={map} zones={home.zones} selectedId={selected} onSelect={setSelected} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <MapLegend />
            <p className="text-xs text-muted">{t('状態は点検・是正の記録から算出', 'State is computed from inspection and improvement records')}</p>
          </div>
          {zone && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-line bg-panel2 p-3 text-sm">
              <span className="font-bold">
                {zone.code} {zone.name}
              </span>
              <ZoneStateBadge state={zone.state} />
              <span className="text-muted">
                {t('最終点検', 'Last inspection')}: {zone.lastInspectedAt ? fmtDateTime(zone.lastInspectedAt, locale) : t('記録なし', 'none')}
              </span>
              <span className="text-muted">
                {t('未解決', 'Open')}: {zone.openCount}
              </span>
              <button type="button" className="btn btn-sm ml-auto" onClick={() => route.go(`/zones/${zone.id}`)}>
                {t('詳細を見る', 'Details')} <ChevronRight size={15} aria-hidden />
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

export function HomeScreen() {
  const { me } = useApp();
  const { t, locale } = usePrefs();
  const q = useOp('home.summary');
  return (
    <QueryView q={q} rows={8}>
      {(home) => {
        const manager = home.all !== null;
        const mineOpen = home.mine.filter((x) => x.status === 'planned');
        const mineDone = home.mine.filter((x) => x.status === 'done' && x.day === home.today).length;
        const mineToday = home.mine.filter((x) => x.day === home.today).length;
        return (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl">{t(`${me.user.name} さん、おつかれさまです`, `Hello, ${me.user.name}`)}</h1>
              <p className="text-sm text-muted">{fmtDay(home.today, locale, { weekday: true, year: true })}</p>
            </div>

            {/*
              One grid, two reading orders:
              - small screens: my tasks first (the worker's primary action), then KPIs, shortcuts, map, lists
              - wide screens (wireframe layout): KPI row + map on the left two columns, task / activity lists on the right
            */}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            {/* Left column on wide screens. On small screens the wrapper dissolves (display: contents) and `order-*` decides. */}
            <div className="contents xl:col-span-2 xl:block xl:space-y-4">
            <div className="order-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Kpi icon={<CheckCircle2 size={22} aria-hidden />} label={t('本日の完了率（全体）', 'Completion today (site)')} value={home.completion.rate === null ? '—' : home.completion.rate} unit={home.completion.rate === null ? undefined : '%'}>
                <Meter value={home.completion.rate} label={t('本日の完了率', 'Completion today')} />
                <p className="mt-1 text-xs text-muted">{home.completion.total === 0 ? t('本日の対象作業なし（0%ではありません）', 'No tasks scheduled today (not 0%)') : t(`${home.completion.total}件中 ${home.completion.done}件 完了`, `${home.completion.done} of ${home.completion.total} done`)}</p>
              </Kpi>
              <Kpi icon={<AlertTriangle size={22} aria-hidden />} tone="warn" label={t('未解決の是正・改善', 'Open improvements')} value={home.unresolved} unit={t('件', '')} to="/improvements">
                <p className="mt-1 text-xs text-muted">
                  {t('確認待ち', 'Awaiting review')} {home.reviewWaiting} ・ {t('再発/再開', 'Recurring')} {home.recurring}
                </p>
              </Kpi>
              <Kpi icon={<Clock size={22} aria-hidden />} tone={home.overdue > 0 ? 'danger' : 'ok'} label={t('期限超過', 'Overdue')} value={home.overdue} unit={t('件', '')} to="/improvements?view=list&overdue=1">
                <p className="mt-1 text-xs text-muted">{t(`直近7日の未記録作業 ${home.missedLast7Days}件`, `${home.missedLast7Days} task(s) not recorded in the last 7 days`)}</p>
              </Kpi>
            </div>

            <div className="order-3 grid grid-cols-3 gap-2 lg:hidden">
              {[
                { to: '/tasks', icon: <ClipboardCheck size={24} aria-hidden />, label: t('点検', 'Check') },
                { to: '/improvements/new', icon: <Camera size={24} aria-hidden />, label: t('気づきを記録', 'Report') },
                { to: '/improvements', icon: <Wrench size={24} aria-hidden />, label: t('是正', 'Fix') },
              ].map((s) => (
                <A key={s.to} to={s.to} className="card flex min-h-20 flex-col items-center justify-center gap-1 text-sm font-bold text-accent">
                  {s.icon}
                  {s.label}
                </A>
              ))}
            </div>

              <div className="order-4">
                <MapPanel home={home} />
              </div>
            </div>
            {/* Right column on wide screens. */}
            <div className="contents xl:block xl:space-y-4">
            <Card
              className="order-1"
              title={
                <span className="flex items-center gap-2">
                  {t('今日の担当', 'My tasks today')}
                  <Badge tone={mineToday > 0 && mineDone === mineToday ? 'ok' : 'neutral'}>
                    {mineDone} / {mineToday} {t('完了', 'done')}
                  </Badge>
                </span>
              }
              actions={
                <A to="/tasks" className="btn btn-sm">
                  {t('すべて見る', 'See all')}
                </A>
              }
              bodyClass="p-0"
            >
              {home.mine.length === 0 ? (
                <Empty title={t('今日の担当はありません', 'Nothing is assigned to you today')} hint={t('予定は「予定・当番表」で確認できます。', 'See “Schedule & rota” for upcoming work.')} />
              ) : (
                <ul className="divide-y divide-line">
                  {home.mine.map((task) => (
                    <TaskRow key={task.id} task={task} today={home.today} />
                  ))}
                </ul>
              )}
              {mineOpen.length > 0 && <p className="border-t border-line px-4 py-2 text-xs text-muted">{t('行をタップ → 完了（チェックリストがある作業は点検画面が開きます）', 'Tap a row → complete (tasks with a checklist open the inspection screen)')}</p>}
            </Card>
              <div className="order-5 space-y-4">
                {manager && home.all && (
                  <Card title={t('本日の全体予定', 'Today across the site')} bodyClass="p-0" actions={<A to="/schedule" className="btn btn-sm">{t('当番表', 'Rota')}</A>}>
                    {home.all.length === 0 ? (
                      <Empty title={t('本日の予定はありません', 'Nothing scheduled today')} />
                    ) : (
                      <ul className="divide-y divide-line text-sm">
                        {home.all.map((x) => (
                          <li key={x.id} className="flex items-center gap-2 px-4 py-2">
                            {x.status === 'done' ? <CheckCircle2 size={16} className="shrink-0 text-ok" aria-hidden /> : <CircleDashed size={16} className="shrink-0 text-muted" aria-hidden />}
                            <span className="min-w-0 flex-1 truncate">
                              {x.zoneCode && <span className="mr-1 font-semibold">{x.zoneCode}</span>}
                              {x.title}
                            </span>
                            <span className="shrink-0 text-xs text-muted">{x.assignees.map((a) => a.name).join(' / ') || t('未割当', 'Unassigned')}</span>
                            <span className="sr-only">{x.status === 'done' ? t('完了', 'done') : t('未完了', 'not done')}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                )}
                <Card title={t('最近の是正・改善', 'Recent improvements')} bodyClass="p-0" actions={<A to="/improvements" className="btn btn-sm">{t('ボード', 'Board')}</A>}>
                  {home.recent.length === 0 ? (
                    <Empty title={t('まだ登録がありません', 'Nothing registered yet')} />
                  ) : (
                    <ul className="divide-y divide-line text-sm">
                      {home.recent.map((r) => (
                        <li key={r.id}>
                          <A to={`/improvements/${r.id}`} className="flex min-h-11 items-center gap-2 px-4 py-2 hover:bg-panel2">
                            <span className="min-w-0 flex-1 truncate">
                              <span className="mr-1 text-muted">#{r.seq}</span>
                              {r.title}
                            </span>
                            {r.overdue && <OverdueBadge />}
                            <StatusBadge status={r.status} />
                          </A>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                {home.myImprovements.length > 0 && (
                  <Card title={<span className="flex items-center gap-2"><Repeat size={16} aria-hidden />{t('自分が担当の是正・改善', 'Improvements assigned to me')}</span>} bodyClass="p-0">
                    <ul className="divide-y divide-line text-sm">
                      {home.myImprovements.map((r) => (
                        <li key={r.id}>
                          <A to={`/improvements/${r.id}`} className="flex min-h-11 items-center gap-2 px-4 py-2 hover:bg-panel2">
                            <span className="min-w-0 flex-1 truncate">#{r.seq} {r.title}</span>
                            <span className={cx('shrink-0 text-xs', r.overdue ? 'font-bold text-danger' : 'text-muted')}>{r.dueDate ? t(`期限 ${fmtDay(r.dueDate, locale)}`, `Due ${fmtDay(r.dueDate, locale)}`) : t('期限なし', 'No due date')}</span>
                          </A>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
              </div>
            </div>
            </div>
            <p className="text-xs text-muted">{t('集計は表示時点の記録から算出しています（分母が0の率は「対象なし」と表示）。', 'Figures are computed from the records at load time (a rate with a zero denominator is shown as “n/a”).')}</p>
          </div>
        );
      }}
    </QueryView>
  );
}
