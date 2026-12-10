'use client';

import { AlertTriangle, BellOff, CheckCircle2, CircleDashed, Radio, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { OpOutput } from '@/core/ops';
import { A, useAction, useApp, useOp, usePrefs } from '../app';
import { FloorMapView, MapLegend } from '../floor-map';
import { fmtDateTime, fmtDay, notificationLabel } from '../labels';
import { Badge, Btn, Card, cx, Empty, Meter, PageHeader, Pager, QueryView, StatusBadge } from '../ui';

// ------------------------------------------------------------------ notifications
export function NotificationsScreen() {
  const { port, me, reloadMe } = useApp();
  const { t, locale } = usePrefs();
  const [page, setPage] = useState(1);
  const q = useOp('notifications.list', { page, pageSize: 25 });
  const act = useAction();
  const read = (id?: string) => act.run(() => port.call('notifications.read', { id })).then(reloadMe);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title={t('通知', 'Notifications')} actions={me.unread > 0 ? <Btn busy={act.saving} onClick={() => read()}>{t('すべて既読にする', 'Mark all as read')}</Btn> : undefined} />
      <Card bodyClass="p-0">
        <QueryView q={q}>
          {(l) => l.total === 0 ? <Empty title={t('通知はありません', 'No notifications')} /> : (
            <>
              <ul className="divide-y divide-line text-sm">
                {l.data.map((n) => {
                  const p = n.payload as { title?: string; seq?: number; day?: string; name?: string; template?: string; zone?: string | null; ng?: number };
                  const detail = [p.seq ? `#${p.seq}` : '', p.title ?? p.name ?? p.template ?? '', p.zone ?? '', p.day ? fmtDay(p.day, locale, { weekday: true }) : '', p.ng ? `NG ${p.ng}` : ''].filter(Boolean).join(' ');
                  const body = (
                    <span className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2">
                      {!n.readAt && <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-label={t('未読', 'Unread')} />}
                      <span className="min-w-0 flex-1"><span className={cx(!n.readAt && 'font-semibold')}>{notificationLabel(n.kind, locale)}</span><span className="block truncate text-muted">{detail}</span></span>
                      <span className="text-xs text-muted">{fmtDateTime(n.createdAt, locale, me.org.timezone)}</span>
                    </span>
                  );
                  return <li key={n.id}>{n.link ? <A to={n.link} className="block hover:bg-panel2" onClick={() => { if (!n.readAt) void read(n.id); }}>{body}</A> : body}</li>;
                })}
              </ul>
              <div className="px-3"><Pager page={l.page} pageSize={l.pageSize} total={l.total} onPage={setPage} /></div>
            </>
          )}
        </QueryView>
      </Card>
      <p className="flex items-center gap-2 text-xs text-muted"><BellOff size={14} aria-hidden />{t('通知はアプリ内のみです（このバージョンに端末へのプッシュ配信はありません）。', 'Notifications are in-app only (this version does not deliver push messages to devices).')}</p>
    </div>
  );
}

// ------------------------------------------------------------------ signage board (shared by the in-app preview and the paired /kiosk display)
export type Board = OpOutput<'kiosk.preview'>;

const STALE_AFTER_MS = 100_000;

/**
 * Wall-display layout. "Live" is derived from the age of the data actually on screen (server timestamp of the
 * last successful read); when refreshing fails the board says so instead of pretending to be current.
 */
export function KioskBoardView({ board, lastError }: { board: Board; lastError: string | null }) {
  const { t, locale } = usePrefs();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const age = now - Date.parse(board.generatedAt);
  const live = age < STALE_AFTER_MS && !lastError;
  const map = board.maps[0];
  const time = new Intl.DateTimeFormat(locale === 'ja' ? 'ja-JP' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl">{board.orgName}</h1>
          <p className="text-lg text-muted">{fmtDay(board.today, locale, { weekday: true, year: true })} ・ <span className="tabular-nums">{time.format(new Date(now))}</span></p>
        </div>
        <p className="flex flex-wrap items-center gap-2 text-sm" role="status" aria-live="polite">
          {live ? <Badge tone="ok" icon={<Radio size={13} aria-hidden />}>{t('ライブ', 'Live')}</Badge> : <Badge tone="danger" icon={<WifiOff size={13} aria-hidden />}>{t('更新が止まっています', 'Not updating')}</Badge>}
          <span className="text-muted">{t('データ取得', 'Data as of')}: <span className="tabular-nums">{time.format(new Date(board.generatedAt))}</span></span>
        </p>
      </header>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="card p-5">
          <p className="text-sm font-semibold text-muted">{t('本日の完了率', 'Completion today')}</p>
          <p className="text-6xl font-extrabold tabular-nums">{board.completion.rate === null ? '—' : `${board.completion.rate}%`}</p>
          <Meter value={board.completion.rate} label={t('本日の完了率', 'Completion today')} />
          <p className="mt-1 text-sm text-muted">{board.completion.total === 0 ? t('本日の対象作業なし', 'No tasks scheduled today') : t(`${board.completion.total}件中 ${board.completion.done}件`, `${board.completion.done} of ${board.completion.total}`)}</p>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <AlertTriangle size={44} className="shrink-0 text-warn" aria-hidden />
          <div><p className="text-sm font-semibold text-muted">{t('未解決の是正・改善', 'Open improvements')}</p><p className="text-6xl font-extrabold tabular-nums">{board.unresolved}</p></div>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <AlertTriangle size={44} className={cx('shrink-0', board.overdue > 0 ? 'text-danger' : 'text-muted')} aria-hidden />
          <div><p className="text-sm font-semibold text-muted">{t('期限超過', 'Overdue')}</p><p className="text-6xl font-extrabold tabular-nums">{board.overdue}</p></div>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title={t('フロアマップ', 'Floor map')}>
          {map ? <><FloorMapView map={map} zones={board.zones} /><div className="mt-3"><MapLegend /></div></> : <p className="text-muted">{t('マップがありません', 'No map')}</p>}
        </Card>
        <div className="space-y-4">
          <Card title={t('本日の作業', 'Today’s tasks')} bodyClass="p-0">
            {board.tasks.length === 0 ? <p className="p-4 text-muted">{t('本日の予定はありません', 'Nothing scheduled today')}</p> : (
              <ul className="divide-y divide-line text-lg">
                {board.tasks.map((x) => (
                  <li key={x.id} className="flex items-center gap-3 px-4 py-2">
                    {x.status === 'done' ? <CheckCircle2 size={22} className="shrink-0 text-ok" aria-hidden /> : <CircleDashed size={22} className="shrink-0 text-muted" aria-hidden />}
                    <span className="min-w-0 flex-1 truncate">{x.zoneCode && <span className="mr-2 font-bold">{x.zoneCode}</span>}{x.title}</span>
                    {board.showNames && <span className="shrink-0 text-sm text-muted">{x.assignees.join(' / ')}</span>}
                    <span className="shrink-0 text-sm">{x.status === 'done' ? t('完了', 'Done') : t('未完了', 'Open')}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title={t('最近の是正・改善', 'Recent improvements')} bodyClass="p-0">
            <ul className="divide-y divide-line">
              {board.recent.map((r) => (
                <li key={r.seq} className="flex items-center gap-2 px-4 py-2"><span className="min-w-0 flex-1 truncate"><span className="mr-1 text-muted">#{r.seq}</span>{r.title}</span><StatusBadge status={r.status} /></li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <p className="text-xs text-muted">{board.showNames ? t('担当者名を表示中（組織設定）。写真は表示されません。', 'Names are shown (organisation setting). Photos are never shown.') : t('掲示モードでは氏名と写真を表示しません。', 'Signage mode shows no names and no photos.')}{lastError && <span className="ml-2 font-semibold text-danger">{lastError}</span>}</p>
    </div>
  );
}

/** In-app preview for leaders / admins (the paired display itself lives at /kiosk). */
export function SignageScreen() {
  const { t } = usePrefs();
  const q = useOp('kiosk.preview');
  const { reload } = q;
  useEffect(() => {
    const id = window.setInterval(reload, 30_000);
    return () => window.clearInterval(id);
  }, [reload]);
  return (
    <div className="space-y-4">
      <PageHeader title={t('掲示モードのプレビュー', 'Signage preview')} sub={t('大型画面に表示される内容です。30秒ごとに再取得します。', 'What the wall display shows. Refetched every 30 seconds.')} actions={<A to="/settings/signage" className="btn">{t('端末の管理', 'Manage displays')}</A>} />
      <QueryView q={q} rows={8}>{(b) => <KioskBoardView board={b} lastError={q.error ? t('再取得に失敗しました', 'Refresh failed') : null} />}</QueryView>
    </div>
  );
}
