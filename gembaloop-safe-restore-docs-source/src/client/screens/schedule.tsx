'use client';

import { ArrowDown, ArrowUp, CalendarOff, ChevronLeft, ChevronRight, Eye, History, Plus, Send, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { addDays, addMonths, eachDay, monthEnd, monthStart, weekday, weekStartOf, type Day } from '@/core/domain/dates';
import { can } from '@/core/domain/rules';
import type { OpInput, OpOutput } from '@/core/ops';
import type { OccurrenceRow, TaskDefRow } from '@/core/ops/schedule';
import { A, useAction, useApp, useOp, usePrefs, useRoute } from '../app';
import { fmtDateTime, fmtDay, taskKindLabel, WEEKDAYS } from '../labels';
import { Badge, Btn, Card, cx, Dialog, Empty, Field, PageHeader, QueryView, Seg } from '../ui';
import { TaskRow } from './tasks';

type DefInput = OpInput<'taskDefs.save'>;
type Tab = 'calendar' | 'rota' | 'defs' | 'days';

const statusMark = (o: OccurrenceRow): { mark: string; cls: string; ja: string; en: string } =>
  o.status === 'done' ? { mark: '✓', cls: 'text-ok', ja: '完了', en: 'done' } : o.status === 'skipped' ? { mark: '–', cls: 'text-muted', ja: 'スキップ', en: 'skipped' } : o.missed ? { mark: '!', cls: 'text-danger', ja: '未記録', en: 'not recorded' } : { mark: '○', cls: 'text-muted', ja: '予定', en: 'planned' };

// ------------------------------------------------------------------ occurrence dialog (assign / swap / history)
function OccurrenceDialog({ occ, all, onClose }: { occ: OccurrenceRow | null; all: OccurrenceRow[]; onClose: () => void }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const staff = can.manageWork({ id: me.user.id, role: me.user.role, name: me.user.name });
  const users = useOp('users.list', {});
  const detail = useOp('occurrences.get', { id: occ?.id ?? '00000000-0000-4000-8000-000000000000' }, { enabled: Boolean(occ) });
  const act = useAction();
  const [ids, setIds] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [swapWith, setSwapWith] = useState('');
  useEffect(() => {
    setIds(occ?.assignees.map((a) => a.id) ?? []);
    setReason('');
    setSwapWith('');
  }, [occ]);
  if (!occ) return null;
  const locked = occ.day < me.today || occ.status !== 'planned';
  const candidates = all.filter((o) => o.taskDefId === occ.taskDefId && o.id !== occ.id && o.day >= me.today && o.status === 'planned');
  const other = candidates.find((o) => o.id === swapWith);
  return (
    <Dialog open onClose={onClose} wide title={`${fmtDay(occ.day, locale, { weekday: true })} ・ ${occ.zoneCode ? `${occ.zoneCode} ` : ''}${occ.title}`}>
      <div className="space-y-4 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <Badge>{taskKindLabel(occ.kind, locale)}</Badge>
          <span className={statusMark(occ).cls}>{statusMark(occ).mark} {t(statusMark(occ).ja, statusMark(occ).en)}</span>
          {!occ.published && <Badge tone="warn">{t('未公開（作業者には見えません）', 'Unpublished (hidden from workers)')}</Badge>}
          <span>{t('担当', 'Assigned')}: {occ.assignees.map((a) => a.name).join(' / ') || t('未割当', 'nobody')}</span>
        </p>
        {staff && !locked && (
          <>
            <fieldset className="rounded-lg border border-line p-3">
              <legend className="px-1 text-xs font-semibold text-muted">{t('担当を変更', 'Change assignees')}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {(users.data ?? []).filter((u) => u.role !== 'viewer').map((u) => (
                  <label key={u.id} className="flex min-h-10 items-center gap-2">
                    <input type="checkbox" className="h-5 w-5" checked={ids.includes(u.id)} onChange={(e) => setIds((cur) => (e.target.checked ? [...cur, u.id] : cur.filter((x) => x !== u.id)))} />
                    {u.name}
                  </label>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <Field label={t('理由（履歴に残ります）', 'Reason (kept in the history)')} className="min-w-48 flex-1">{(id) => <input id={id} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('例：休暇のため', 'e.g. on leave')} />}</Field>
                <Btn primary busy={act.saving} onClick={() => act.run(() => port.call('occurrences.assign', { id: occ.id, version: occ.version, assigneeIds: ids, reason }), { ok: t('担当を変更しました', 'Assignees changed') }).then((r) => r && onClose())}>{t('変更を保存', 'Save')}</Btn>
              </div>
            </fieldset>
            {candidates.length > 0 && (
              <fieldset className="rounded-lg border border-line p-3">
                <legend className="px-1 text-xs font-semibold text-muted">{t('振替（別の日と担当を入れ替え）', 'Swap turns with another day')}</legend>
                <div className="flex flex-wrap items-end gap-2">
                  <select className="input !w-auto min-w-52 flex-1" aria-label={t('入れ替える日', 'Day to swap with')} value={swapWith} onChange={(e) => setSwapWith(e.target.value)}>
                    <option value="">{t('入れ替える日を選択…', 'Choose a day…')}</option>
                    {candidates.map((o) => <option key={o.id} value={o.id}>{fmtDay(o.day, locale, { weekday: true })} — {o.assignees.map((a) => a.name).join(' / ') || '—'}</option>)}
                  </select>
                  <Btn busy={act.saving} disabled={!other} onClick={() => other && act.run(() => port.call('occurrences.swap', { a: { id: occ.id, version: occ.version }, b: { id: other.id, version: other.version }, reason: reason || 'swap' }), { ok: t('振り替えました', 'Swapped') }).then((r) => r && onClose())}>{t('振り替える', 'Swap')}</Btn>
                </div>
              </fieldset>
            )}
            <div className="flex flex-wrap gap-2">
              <Btn small onClick={() => { const r = window.prompt(t('スキップの理由', 'Reason for skipping')); if (r) void act.run(() => port.call('occurrences.skip', { id: occ.id, version: occ.version, reason: r }), { ok: t('スキップにしました', 'Marked as skipped') }).then((x) => x && onClose()); }}>{t('この回をスキップ', 'Skip this turn')}</Btn>
            </div>
          </>
        )}
        {staff && occ.status !== 'planned' && !occ.inspectionId && (
          <Btn small onClick={() => { const r = window.prompt(t('記録を取り消す理由', 'Reason for reopening')); if (r) void act.run(() => port.call('occurrences.reopen', { id: occ.id, version: occ.version, reason: r }), { ok: t('未完了に戻しました', 'Reopened') }).then((x) => x && onClose()); }}>{t('記録を取り消して未完了に戻す', 'Reopen')}</Btn>
        )}
        {locked && occ.day < me.today && <p className="text-xs text-muted">{t('過去の日付は確定済みのため、担当は変更できません。', 'Past days are closed: assignees cannot be changed.')}</p>}
        <div>
          <p className="mb-1 flex items-center gap-1 font-semibold"><History size={15} aria-hidden />{t('変更履歴', 'History')}</p>
          <QueryView q={detail} rows={2}>
            {(d) => d.events.length === 0 ? <p className="text-muted">{t('履歴はありません。', 'No history.')}</p> : (
              <ul className="space-y-1">
                {d.events.map((e) => {
                  const det = e.detail as { reason?: string; late?: boolean };
                  const label: Record<string, [string, string]> = { generate: ['自動生成', 'Generated'], publish: ['公開', 'Published'], assign: ['担当変更', 'Reassigned'], complete: ['完了を記録', 'Completed'], skip: ['スキップ', 'Skipped'], reopen: ['取り消し', 'Reopened'] };
                  return <li key={e.id} className="text-muted"><span className="tabular-nums">{fmtDateTime(e.at, locale, me.org.timezone)}</span> {e.actorName ?? t('システム', 'System')}: <span className="font-semibold text-ink">{(label[e.kind] ?? [e.kind, e.kind])[locale === 'ja' ? 0 : 1]}</span>{det.reason ? ` — ${det.reason}` : ''}{det.late ? t('（遅れて記録）', ' (late entry)') : ''}</li>;
                })}
              </ul>
            )}
          </QueryView>
        </div>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ task definition editor
const emptyDef = (today: Day): DefInput => ({ title: '', kind: 'cleaning', templateId: null, zoneId: null, recurrence: { freq: 'weekly', weekdays: [1, 2, 3, 4, 5] }, startDate: today, endDate: null, onClosed: 'skip', startTime: null, assigneesPer: 1, rotation: [], autoPublish: true, active: true });

function DefDialog({ def, open, onClose }: { def: TaskDefRow | null; open: boolean; onClose: () => void }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const users = useOp('users.list', {}, { enabled: open });
  const zones = useOp('zones.list', {}, { enabled: open });
  const templates = useOp('templates.list', {}, { enabled: open });
  const act = useAction();
  const [f, setF] = useState<DefInput>(emptyDef(me.today));
  const [preview, setPreview] = useState<OpOutput<'taskDefs.preview'> | null>(null);
  useEffect(() => {
    setPreview(null);
    setF(def ? { id: def.id, version: def.version, title: def.title, kind: def.kind, templateId: def.templateId, zoneId: def.zoneId, recurrence: def.recurrence, startDate: def.startDate, endDate: def.endDate, onClosed: def.onClosed, startTime: def.startTime, assigneesPer: def.assigneesPer, rotation: def.rotation, autoPublish: def.autoPublish, active: def.active } : emptyDef(me.today));
  }, [def, open, me.today]);
  const set = <K extends keyof DefInput>(k: K, v: DefInput[K]) => setF((cur) => ({ ...cur, [k]: v }));
  const rec = f.recurrence;
  const rotation = f.rotation ?? [];
  const name = (id: string) => users.data?.find((u) => u.id === id)?.name ?? '…';
  const move = (i: number, d: number) => { const r = [...rotation]; const j = i + d; if (j < 0 || j >= r.length) return; [r[i], r[j]] = [r[j] as string, r[i] as string]; set('rotation', r); };
  const doPreview = async () => {
    const { id: _id, version: _v, ...defOnly } = f;
    const r = await act.run(() => port.call('taskDefs.preview', { def: defOnly, from: me.today, to: addDays(me.today, 27) }));
    if (r) setPreview(r);
  };
  const save = async () => {
    const r = await act.run(() => port.call('taskDefs.save', f), { ok: t('定期作業を保存しました', 'Recurring task saved') });
    if (r) onClose();
  };
  return (
    <Dialog open={open} onClose={onClose} wide title={def ? t('定期作業を編集', 'Edit recurring task') : t('定期作業を追加', 'Add recurring task')} footer={<><Btn icon={<Eye size={16} aria-hidden />} busy={act.saving} disabled={f.title.trim() === ''} onClick={doPreview}>{t('4週間分をプレビュー', 'Preview 4 weeks')}</Btn><Btn onClick={onClose}>{t('キャンセル', 'Cancel')}</Btn><Btn primary busy={act.saving} disabled={f.title.trim() === ''} onClick={save}>{t('保存', 'Save')}</Btn></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('作業名', 'Title')}>{(id) => <input id={id} className="input" maxLength={120} value={f.title} onChange={(e) => set('title', e.target.value)} />}</Field>
          <Field label={t('種類', 'Kind')}>{(id) => <select id={id} className="input" value={f.kind} onChange={(e) => set('kind', e.target.value as DefInput['kind'])}>{(['cleaning', 'inspection', 'other'] as const).map((k) => <option key={k} value={k}>{taskKindLabel(k, locale)}</option>)}</select>}</Field>
          <Field label={t('チェックリスト', 'Checklist')} hint={t('設定すると、作業の完了＝チェックリストの提出になります。', 'When set, the task is completed by submitting the checklist.')}>{(id) => <select id={id} className="input" value={f.templateId ?? ''} onChange={(e) => set('templateId', e.target.value || null)}><option value="">{t('なし（ワンタップで完了）', 'None (one-tap completion)')}</option>{(templates.data ?? []).filter((x) => x.currentVersion > 0).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
          <Field label={t('区画・設備', 'Zone / equipment')}>{(id) => <select id={id} className="input" value={f.zoneId ?? ''} onChange={(e) => set('zoneId', e.target.value || null)}><option value="">{t('（指定しない）', '(none)')}</option>{(zones.data ?? []).map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}</select>}</Field>
        </div>
        <fieldset className="rounded-lg border border-line p-3">
          <legend className="px-1 text-xs font-semibold text-muted">{t('周期', 'Recurrence')}</legend>
          <div className="flex flex-wrap items-center gap-3">
            <select className="input !w-auto" aria-label={t('周期の種類', 'Frequency')} value={rec.freq} onChange={(e) => { const v = e.target.value; set('recurrence', v === 'daily' ? { freq: 'daily' } : v === 'weekly' ? { freq: 'weekly', weekdays: [1, 2, 3, 4, 5] } : v === 'monthly' ? { freq: 'monthly', monthDay: 1 } : { freq: 'interval', intervalDays: 14 }); }}>
              <option value="daily">{t('毎日', 'Daily')}</option>
              <option value="weekly">{t('毎週（曜日指定）', 'Weekly (weekdays)')}</option>
              <option value="monthly">{t('毎月（日付指定）', 'Monthly (day of month)')}</option>
              <option value="interval">{t('任意の間隔（N日ごと）', 'Every N days')}</option>
            </select>
            {rec.freq === 'weekly' && (
              <span className="flex flex-wrap gap-1" role="group" aria-label={t('曜日', 'Weekdays')}>
                {WEEKDAYS[locale].map((w, i) => <button key={w} type="button" aria-pressed={rec.weekdays.includes(i)} onClick={() => { const next = rec.weekdays.includes(i) ? rec.weekdays.filter((x) => x !== i) : [...rec.weekdays, i].sort(); if (next.length > 0) set('recurrence', { freq: 'weekly', weekdays: next }); }} className={cx('btn btn-sm !min-w-10', rec.weekdays.includes(i) && 'btn-primary')}>{w}</button>)}
              </span>
            )}
            {rec.freq === 'monthly' && <label className="flex items-center gap-2 text-sm">{t('毎月', 'Day')}<input className="input !w-20" type="number" min={1} max={31} value={rec.monthDay} onChange={(e) => set('recurrence', { freq: 'monthly', monthDay: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} />{t('日（月末を超える場合は月末）', '(last day when the month is shorter)')}</label>}
            {rec.freq === 'interval' && <label className="flex items-center gap-2 text-sm"><input className="input !w-20" type="number" min={1} max={366} value={rec.intervalDays} onChange={(e) => set('recurrence', { freq: 'interval', intervalDays: Math.min(366, Math.max(1, Number(e.target.value) || 1)) })} />{t('日ごと（開始日から）', 'days (from the start date)')}</label>}
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
            <Field label={t('開始日', 'Start')}>{(id) => <input id={id} className="input" type="date" value={f.startDate} onChange={(e) => e.target.value && set('startDate', e.target.value)} />}</Field>
            <Field label={t('終了日（任意）', 'End (optional)')}>{(id) => <input id={id} className="input" type="date" value={f.endDate ?? ''} onChange={(e) => set('endDate', e.target.value || null)} />}</Field>
            <Field label={t('開始時刻（任意）', 'Time (optional)')}>{(id) => <input id={id} className="input" type="time" value={f.startTime ?? ''} onChange={(e) => set('startTime', e.target.value || null)} />}</Field>
            <Field label={t('休日に当たる場合', 'On a closed day')}>{(id) => <select id={id} className="input" value={f.onClosed} onChange={(e) => set('onClosed', e.target.value as DefInput['onClosed'])}><option value="skip">{t('休み（順番は消費しない）', 'Skip (no turn used)')}</option><option value="next">{t('次の稼働日に振替', 'Move to next open day')}</option><option value="run">{t('休日でも実施', 'Run anyway')}</option></select>}</Field>
          </div>
        </fieldset>
        <fieldset className="rounded-lg border border-line p-3">
          <legend className="px-1 text-xs font-semibold text-muted">{t('当番（ローテーション）', 'Rota (rotation)')}</legend>
          {rotation.length === 0 ? <p className="text-sm text-muted">{t('メンバーを追加すると、上から順に公平に割り当てます。空のままなら担当なしで生成します。', 'Add members: turns are assigned fairly in this order. Leave empty to generate tasks without an assignee.')}</p> : (
            <ol className="space-y-1">
              {rotation.map((id, i) => (
                <li key={`${id}-${i}`} className="flex items-center gap-2 text-sm">
                  <span className="w-6 text-right tabular-nums text-muted">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate">{name(id)}</span>
                  <Btn small ghost aria-label={t('上へ', 'Move up')} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} aria-hidden /></Btn>
                  <Btn small ghost aria-label={t('下へ', 'Move down')} disabled={i === rotation.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} aria-hidden /></Btn>
                  <Btn small ghost aria-label={t('外す', 'Remove')} onClick={() => set('rotation', rotation.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden /></Btn>
                </li>
              ))}
            </ol>
          )}
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <select className="input !w-auto min-w-44" aria-label={t('当番に追加するメンバー', 'Member to add')} value="" onChange={(e) => e.target.value && set('rotation', [...rotation, e.target.value])}>
              <option value="">{t('メンバーを追加…', 'Add member…')}</option>
              {(users.data ?? []).filter((u) => u.role !== 'viewer' && !rotation.includes(u.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
            <label className="flex items-center gap-2 text-sm">{t('1回あたり', 'Per turn')}<input className="input !w-16" type="number" min={1} max={10} value={f.assigneesPer} onChange={(e) => set('assigneesPer', Math.min(10, Math.max(1, Number(e.target.value) || 1)))} />{t('人', 'people')}</label>
          </div>
        </fieldset>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={f.autoPublish} onChange={(e) => set('autoPublish', e.target.checked)} />{t('生成した予定を自動で公開する（OFFにすると、プレビュー確認後に手動で公開）', 'Publish generated tasks automatically (off = publish manually after reviewing the preview)')}</label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={f.active} onChange={(e) => set('active', e.target.checked)} />{t('有効', 'Active')}</label>
        <p className="text-xs text-muted">{t('保存すると「明日以降の未確定分」だけを作り直します。今日・過去の記録、公開済みの当番表、手動で変更した担当は変わりません。', 'Saving re-plans only the open future. Today, the past, a published rota and manual reassignments are never changed.')}</p>
        {preview && (
          <div className="rounded-lg border border-accent p-3">
            <p className="mb-2 font-semibold">{t('プレビュー（今日から4週間・まだ保存されていません）', 'Preview (4 weeks from today — nothing is saved yet)')}</p>
            {preview.plan.length === 0 ? <p className="text-sm text-muted">{t('この期間に該当する日はありません。', 'No occurrence in this period.')}</p> : (
              <>
                <ul className="flex flex-wrap gap-1.5 text-xs">
                  {preview.plan.map((p) => <li key={p.day} className="rounded border border-line px-2 py-1"><span className="font-semibold">{fmtDay(p.day, locale, { weekday: true })}</span> {p.assignees.map(name).join(' / ') || '—'}</li>)}
                </ul>
                {Object.keys(preview.fairness).length > 0 && <p className="mt-2 text-sm">{t('回数（公平性）', 'Turns (fairness)')}: {Object.entries(preview.fairness).map(([u, n]) => `${name(u)} ${n}`).join(' ・ ')}</p>}
              </>
            )}
            {preview.closedDays.length > 0 && <p className="mt-1 text-xs text-muted">{t('休日', 'Closed days')}: {preview.closedDays.map((d) => fmtDay(d, locale)).join(', ')}</p>}
          </div>
        )}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ main screen
export function ScheduleScreen() {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const route = useRoute();
  const staff = can.manageWork({ id: me.user.id, role: me.user.role, name: me.user.name });
  const tab = (['calendar', 'rota', 'defs', 'days'] as Tab[]).find((x) => x === route.segments[1]) ?? 'rota';
  const [view, setView] = useState<'day' | 'week' | 'month'>('month');
  const [cursor, setCursor] = useState<Day>(me.today);
  const [zoneId, setZoneId] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [picked, setPicked] = useState<OccurrenceRow | null>(null);
  const [dayOpen, setDayOpen] = useState<Day | null>(null);
  const [defOpen, setDefOpen] = useState<{ def: TaskDefRow | null } | null>(null);
  const act = useAction();
  const zones = useOp('zones.list', {});
  const users = useOp('users.list', {});

  const range = useMemo((): { from: Day; to: Day } => {
    if (tab === 'rota') { const from = weekStartOf(cursor, 1); return { from, to: addDays(from, 13) }; }
    if (view === 'day') return { from: cursor, to: cursor };
    if (view === 'week') { const from = weekStartOf(cursor, 1); return { from, to: addDays(from, 6) }; }
    const from = weekStartOf(monthStart(cursor), 1);
    return { from, to: addDays(weekStartOf(monthEnd(cursor), 1), 6) };
  }, [tab, view, cursor]);
  const occ = useOp('occurrences.list', { ...range, zoneId: zoneId || undefined, assigneeId: assigneeId || undefined }, { enabled: tab === 'calendar' || tab === 'rota' });
  const defs = useOp('taskDefs.list', { includeInactive: true }, { enabled: tab === 'defs' || tab === 'rota' });
  const cal = useOp('calendar.list', { from: tab === 'days' ? me.today : range.from, to: tab === 'days' ? addDays(me.today, 365) : range.to });
  const closed = (d: Day): boolean => { const ex = cal.data?.find((c) => c.day === d); return ex ? ex.kind === 'holiday' : me.org.closedWeekdays.includes(weekday(d)); };
  const step = (dir: number) => setCursor((c) => (tab === 'rota' ? addDays(c, dir * 14) : view === 'day' ? addDays(c, dir) : view === 'week' ? addDays(c, dir * 7) : addMonths(monthStart(c), dir)));
  const byDay = useMemo(() => { const m = new Map<Day, OccurrenceRow[]>(); for (const o of occ.data ?? []) m.set(o.day, [...(m.get(o.day) ?? []), o]); return m; }, [occ.data]);
  // Due dates of open improvements share the calendar with the recurring work.
  const due = useOp('improvements.due', range, { enabled: tab === 'calendar' });
  const dueRows = due.data;
  const dueByDay = useMemo(() => { const m = new Map<Day, NonNullable<typeof dueRows>>(); for (const d of dueRows ?? []) m.set(d.dueDate, [...(m.get(d.dueDate) ?? []), d]); return m; }, [dueRows]);
  const unpublished = (occ.data ?? []).filter((o) => !o.published && o.day >= me.today).length;

  const nav = (
    <div className="flex flex-wrap items-center gap-2">
      <Btn small aria-label={t('前へ', 'Previous')} onClick={() => step(-1)}><ChevronLeft size={16} aria-hidden /></Btn>
      <span className="min-w-36 text-center font-semibold tabular-nums">{tab === 'rota' || view === 'week' ? `${fmtDay(range.from, locale, { year: true })} – ${fmtDay(range.to, locale)}` : view === 'day' ? fmtDay(cursor, locale, { weekday: true, year: true }) : locale === 'ja' ? `${cursor.slice(0, 4)}年${Number(cursor.slice(5, 7))}月` : cursor.slice(0, 7)}</span>
      <Btn small aria-label={t('次へ', 'Next')} onClick={() => step(1)}><ChevronRight size={16} aria-hidden /></Btn>
      <Btn small onClick={() => setCursor(me.today)}>{t('今日', 'Today')}</Btn>
    </div>
  );
  const filters = (
    <div className="flex flex-wrap items-center gap-2">
      <select className="input !min-h-10 !w-auto" aria-label={t('区画で絞り込み', 'Filter by zone')} value={zoneId} onChange={(e) => setZoneId(e.target.value)}><option value="">{t('すべての区画', 'All zones')}</option>{(zones.data ?? []).map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}</select>
      <select className="input !min-h-10 !w-auto" aria-label={t('担当で絞り込み', 'Filter by assignee')} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}><option value="">{t('すべての担当', 'All assignees')}</option>{(users.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader title={t('予定・当番表', 'Schedule & rota')} sub={t('定期作業の予定、当番の割当、変更履歴。', 'Recurring work, rota assignments and their change history.')} actions={<Seg label={t('表示', 'View')} value={tab} onChange={(v) => route.go(`/schedule/${v}`, { replace: true })} options={[{ value: 'rota', label: t('当番表', 'Rota') }, { value: 'calendar', label: t('カレンダー', 'Calendar') }, { value: 'defs', label: t('定期作業', 'Recurring tasks') }, { value: 'days', label: t('休日・例外', 'Closed days') }]} />} />

      {tab === 'rota' && (
        <Card title={<span className="flex flex-wrap items-center gap-3">{t('当番表（2週間）', 'Rota (2 weeks)')}{nav}</span>} bodyClass="p-0" actions={staff && unpublished > 0 ? <Btn small primary icon={<Send size={14} aria-hidden />} busy={act.saving} onClick={() => act.run(() => port.call('schedule.publish', { from: range.from < me.today ? me.today : range.from, to: range.to }), { ok: t('表示中の期間を公開しました', 'Published the visible period') })}>{t(`未公開 ${unpublished}件を公開`, `Publish ${unpublished} unpublished`)}</Btn> : undefined}>
          <div className="border-b border-line p-3">{filters}</div>
          <QueryView q={occ}>
            {(rows) => {
              const days = eachDay(range.from, range.to);
              const ids = [...new Set(rows.map((r) => r.taskDefId))];
              const title = (id: string) => rows.find((r) => r.taskDefId === id);
              return ids.length === 0 ? <Empty title={t('この期間の予定はありません', 'Nothing scheduled in this period')} hint={staff ? t('「定期作業」タブで清掃・点検の周期と当番を設定します。', 'Set up cleaning / inspection cycles and rotas under “Recurring tasks”.') : undefined} /> : (
                <div className="scroll-x" tabIndex={0}>
                  <table className="table min-w-[980px] text-center">
                    <thead>
                      <tr>
                        <th className="sticky left-0 z-10 bg-panel !text-left">{t('作業', 'Task')}</th>
                        {days.map((d) => <th key={d} className={cx('!px-1 !text-center', d === me.today && 'text-accent', closed(d) && 'bg-neutral-soft')}><span className="block">{Number(d.slice(8))}</span><span className="block font-normal">{WEEKDAYS[locale][weekday(d)]}</span></th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {ids.map((id) => (
                        <tr key={id}>
                          <th scope="row" className="sticky left-0 z-10 max-w-44 bg-panel !text-left !text-sm !font-semibold !text-ink"><span className="block truncate">{title(id)?.zoneCode && <span className="mr-1 text-muted">{title(id)?.zoneCode}</span>}{title(id)?.title}</span></th>
                          {days.map((d) => {
                            const o = rows.find((r) => r.taskDefId === id && r.day === d);
                            if (!o) return <td key={d} className={cx('!px-1 text-muted', closed(d) && 'bg-neutral-soft')}>{closed(d) ? <span title={t('休日', 'Closed')}>・</span> : ''}</td>;
                            const m = statusMark(o);
                            return (
                              <td key={d} className={cx('!p-0.5', closed(d) && 'bg-neutral-soft')}>
                                <button type="button" onClick={() => setPicked(o)} className={cx('flex min-h-11 w-full flex-col items-center justify-center rounded px-1 text-xs hover:bg-panel2', !o.published && 'border border-dashed border-warn')}>
                                  <span className="sr-only">{fmtDay(d, locale)} {o.title}: {t(m.ja, m.en)}{o.published ? '' : t('・未公開', ', unpublished')} </span>
                                  <span className={cx('font-bold', m.cls)} aria-hidden>{m.mark}</span>
                                  <span className="max-w-16 truncate">{o.assignees.map((a) => a.name.slice(0, 4)).join('/') || t('未割当', 'none')}</span>
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }}
          </QueryView>
          <p className="border-t border-line px-4 py-2 text-xs text-muted">✓ {t('完了', 'done')} ・ ○ {t('予定', 'planned')} ・ ! {t('未記録', 'not recorded')} ・ – {t('スキップ', 'skipped')} ・ {t('点線枠＝未公開', 'dashed = unpublished')} ・ {t('灰色の列＝休日', 'grey column = closed day')}</p>
        </Card>
      )}

      {tab === 'calendar' && (
        <Card title={<span className="flex flex-wrap items-center gap-3">{nav}</span>} actions={<Seg label={t('期間', 'Range')} value={view} onChange={setView} options={[{ value: 'day', label: t('日', 'Day') }, { value: 'week', label: t('週', 'Week') }, { value: 'month', label: t('月', 'Month') }]} />} bodyClass="p-0">
          <div className="border-b border-line p-3">{filters}</div>
          <QueryView q={occ}>
            {() => view === 'day' ? (
              (byDay.get(cursor) ?? []).length === 0 ? <Empty title={closed(cursor) ? t('休日です', 'Closed day') : t('予定はありません', 'Nothing scheduled')} /> : <ul className="divide-y divide-line">{(byDay.get(cursor) ?? []).map((o) => <TaskRow key={o.id} task={o} today={me.today} showAssignees />)}</ul>
            ) : (
              <div className={cx(view === 'month' && 'scroll-x')}>
                <div className={cx('grid grid-cols-1 sm:grid-cols-7', view === 'month' && 'min-w-[720px] !grid-cols-7')}>
                  {view === 'month' && WEEKDAYS[locale].map((_, i) => <div key={i} className="border-b border-line px-2 py-1 text-center text-xs font-bold text-muted">{WEEKDAYS[locale][(i + 1) % 7]}</div>)}
                  {eachDay(range.from, range.to).map((d) => {
                    const list = byDay.get(d) ?? [];
                    const dim = view === 'month' && d.slice(0, 7) !== cursor.slice(0, 7);
                    return (
                      <button key={d} type="button" onClick={() => setDayOpen(d)} className={cx('min-h-24 border-b border-r border-line p-1.5 text-left align-top hover:bg-panel2', closed(d) && 'bg-neutral-soft', dim && 'bg-panel2')}>
                        <span className="sr-only">{fmtDay(d, locale, { weekday: true })}: {t(`${list.length}件`, `${list.length} task(s)`)} </span>
                        <span aria-hidden={view !== 'week'} className={cx('mb-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-bold tabular-nums', d === me.today ? 'bg-accent text-accent-ink' : dim && 'font-normal text-muted')}>{view === 'week' ? fmtDay(d, locale, { weekday: true }) : Number(d.slice(8))}</span>
                        {cal.data?.find((c) => c.day === d && c.name) && <span className="ml-1 text-[11px] text-muted">{cal.data.find((c) => c.day === d)?.name}</span>}
                        <span className="block space-y-0.5">
                          {list.slice(0, view === 'week' ? 8 : 3).map((o) => { const m = statusMark(o); return <span key={o.id} className="block truncate text-xs"><span className={cx('mr-1 font-bold', m.cls)} aria-hidden>{m.mark}</span>{o.title}</span>; })}
                          {list.length > (view === 'week' ? 8 : 3) && <span className="block text-[11px] text-muted">+{list.length - (view === 'week' ? 8 : 3)}</span>}
                          {(dueByDay.get(d) ?? []).slice(0, 2).map((x) => <span key={x.id} className={cx('block truncate text-xs', x.overdue ? 'font-bold text-danger' : 'text-warn')}><span aria-hidden>◆ </span>{t('期限', 'Due')} #{x.seq} {x.title}</span>)}
                          {(dueByDay.get(d) ?? []).length > 2 && <span className="block text-[11px] text-muted">{t(`期限 ほか${(dueByDay.get(d) ?? []).length - 2}件`, `+${(dueByDay.get(d) ?? []).length - 2} due`)}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </QueryView>
        </Card>
      )}

      {tab === 'defs' && (
        <Card title={t('定期作業（清掃・点検・その他）', 'Recurring tasks')} bodyClass="p-0" actions={staff ? <Btn small primary icon={<Plus size={14} aria-hidden />} onClick={() => setDefOpen({ def: null })}>{t('追加', 'Add')}</Btn> : undefined}>
          <QueryView q={defs}>
            {(list) => list.length === 0 ? <Empty title={t('定期作業がまだありません', 'No recurring task yet')} /> : (
              <ul className="divide-y divide-line text-sm">
                {list.map((d) => {
                  const r = d.recurrence;
                  const freq = r.freq === 'daily' ? t('毎日', 'Daily') : r.freq === 'weekly' ? `${t('毎週', 'Weekly')} ${r.weekdays.map((w) => WEEKDAYS[locale][w]).join(locale === 'ja' ? '・' : ', ')}` : r.freq === 'monthly' ? t(`毎月${r.monthDay}日`, `Monthly on day ${r.monthDay}`) : t(`${r.intervalDays}日ごと`, `Every ${r.intervalDays} days`);
                  return (
                    <li key={d.id} className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2">
                      <span className="min-w-0 flex-1"><span className="font-semibold">{d.title}</span><span className="ml-2 text-muted">{freq}{d.startTime ? ` ${d.startTime}` : ''}</span></span>
                      <Badge>{taskKindLabel(d.kind, locale)}</Badge>
                      <span className="text-xs text-muted">{t(`当番 ${d.rotation.length}人`, `${d.rotation.length} in rota`)}</span>
                      {!d.autoPublish && <Badge tone="info">{t('手動公開', 'Manual publish')}</Badge>}
                      {!d.active && <Badge>{t('停止中', 'Inactive')}</Badge>}
                      {staff && <Btn small onClick={() => setDefOpen({ def: d })}>{t('編集', 'Edit')}</Btn>}
                    </li>
                  );
                })}
              </ul>
            )}
          </QueryView>
        </Card>
      )}

      {tab === 'days' && <ClosedDays staff={staff} />}

      <OccurrenceDialog occ={picked} all={occ.data ?? []} onClose={() => setPicked(null)} />
      <Dialog open={dayOpen !== null} onClose={() => setDayOpen(null)} wide title={dayOpen ? fmtDay(dayOpen, locale, { weekday: true, year: true }) : ''}>
        {dayOpen && (dueByDay.get(dayOpen) ?? []).length > 0 && (
          <div className="mb-3 rounded-lg border border-line p-3">
            <p className="mb-1 text-sm font-semibold">{t('この日が期限の是正・改善', 'Improvements due this day')}</p>
            <ul className="space-y-1 text-sm">
              {(dueByDay.get(dayOpen) ?? []).map((x) => (
                <li key={x.id}><A to={`/improvements/${x.id}`} className="flex min-h-10 flex-wrap items-center gap-2 hover:underline"><span className="min-w-0 flex-1 truncate">#{x.seq} {x.title}</span><span className="text-xs text-muted">{x.assigneeName ?? t('担当未定', 'Unassigned')}</span>{x.overdue && <Badge tone="danger">{t('期限超過', 'Overdue')}</Badge>}</A></li>
              ))}
            </ul>
          </div>
        )}
        {dayOpen && ((byDay.get(dayOpen) ?? []).length === 0 ? <Empty title={closed(dayOpen) ? t('休日です', 'Closed day') : t('予定はありません', 'Nothing scheduled')} /> : (
          <ul className="divide-y divide-line">
            {(byDay.get(dayOpen) ?? []).map((o) => (
              <li key={o.id} className="flex items-center gap-2">
                <ul className="min-w-0 flex-1"><TaskRow task={o} today={me.today} showAssignees /></ul>
                <Btn small onClick={() => { setDayOpen(null); setPicked(o); }}>{t('担当・履歴', 'Rota / history')}</Btn>
              </li>
            ))}
          </ul>
        ))}
      </Dialog>
      <DefDialog def={defOpen?.def ?? null} open={defOpen !== null} onClose={() => setDefOpen(null)} />
    </div>
  );
}

function ClosedDays({ staff }: { staff: boolean }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const act = useAction();
  const list = useOp('calendar.list', { from: me.today, to: addDays(me.today, 365) });
  const [day, setDay] = useState('');
  const [kind, setKind] = useState<'holiday' | 'workday'>('holiday');
  const [name, setName] = useState('');
  return (
    <Card title={<span className="flex items-center gap-2"><CalendarOff size={16} aria-hidden />{t('休日・例外（今日以降）', 'Closed days & exceptions (from today)')}</span>}>
      <p className="mb-3 text-sm text-muted">{t('定休の曜日', 'Regular closed weekdays')}: {me.org.closedWeekdays.length === 0 ? t('なし', 'none') : me.org.closedWeekdays.map((w) => WEEKDAYS[locale][w]).join(locale === 'ja' ? '・' : ', ')}{t('（設定 → 組織 で変更）', ' (change under Settings → Organisation)')}</p>
      <QueryView q={list} rows={2}>
        {(rows) => rows.length === 0 ? <p className="text-sm text-muted">{t('登録された例外はありません。', 'No exceptions registered.')}</p> : (
          <ul className="divide-y divide-line text-sm">
            {rows.map((r) => (
              <li key={r.day} className="flex min-h-11 items-center gap-2 py-1">
                <span className="w-32 font-semibold tabular-nums">{fmtDay(r.day, locale, { weekday: true, year: true })}</span>
                <Badge tone={r.kind === 'holiday' ? 'warn' : 'info'}>{r.kind === 'holiday' ? t('休日', 'Closed') : t('臨時稼働日', 'Extra working day')}</Badge>
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                {staff && <Btn small ghost aria-label={t('削除', 'Delete')} onClick={() => act.run(() => port.call('calendar.set', { day: r.day, kind: null }), { ok: t('削除しました', 'Deleted') })}><Trash2 size={14} aria-hidden /></Btn>}
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      {staff && (
        <form className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); void act.run(() => port.call('calendar.set', { day, kind, name }), { ok: t('登録しました', 'Saved') }).then((r) => r && (setDay(''), setName(''))); }}>
          <Field label={t('日付', 'Date')}>{(id) => <input id={id} className="input" type="date" required min={me.today} value={day} onChange={(e) => setDay(e.target.value)} />}</Field>
          <Field label={t('種類', 'Kind')}>{(id) => <select id={id} className="input" value={kind} onChange={(e) => setKind(e.target.value as 'holiday' | 'workday')}><option value="holiday">{t('休日にする', 'Closed')}</option><option value="workday">{t('稼働日にする（定休日の例外）', 'Working (exception)')}</option></select>}</Field>
          <Field label={t('名称（任意）', 'Name (optional)')} className="min-w-40 flex-1">{(id) => <input id={id} className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Btn type="submit" primary busy={act.saving} disabled={!day}>{t('追加', 'Add')}</Btn>
        </form>
      )}
      <p className="mt-2 text-xs text-muted">{t('休日を追加・変更すると、未確定の将来分は次回の保存・自動生成で反映されます。公開済みの当番表と過去の記録は変わりません。', 'Changes affect the open future on the next generation. A published rota and past records never change.')}</p>
    </Card>
  );
}
