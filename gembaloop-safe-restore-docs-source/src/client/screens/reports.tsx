'use client';

import { Download, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addDays, addMonths, monthEnd, monthStart, type Day } from '@/core/domain/dates';
import type { OpOutput } from '@/core/ops';
import { useAction, useApp, useOp, usePrefs } from '../app';
import { categoryLabel, fmtDay, fmtRate } from '../labels';
import { Btn, Card, Field, Meter, PageHeader, QueryView } from '../ui';

type Summary = OpOutput<'reports.summary'>;
type Preset = 'this_month' | 'last_month' | 'last_7' | 'last_30' | 'custom';

function presetRange(p: Preset, today: Day, custom: { from: Day; to: Day }): { from: Day; to: Day } {
  if (p === 'this_month') return { from: monthStart(today), to: today };
  if (p === 'last_month') { const s = addMonths(monthStart(today), -1); return { from: s, to: monthEnd(s) }; }
  if (p === 'last_7') return { from: addDays(today, -6), to: today };
  if (p === 'last_30') return { from: addDays(today, -29), to: today };
  return custom;
}

export function downloadText(filename: string, mime: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Daily completion rate: one series, one hue (the informational blue — status green stays reserved for "OK").
 * Thin bars with a surface gap, rounded tops anchored to the baseline, recessive grid.
 * A day without scheduled work has NO bar (shown as "–"), never a 0% bar. A table view of the same data follows.
 */
function DailyChart({ days }: { days: Summary['byDay'] }) {
  const { t, locale } = usePrefs();
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = 180;
  const pad = { l: 34, r: 8, t: 10, b: 24 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const n = Math.max(days.length, 1);
  const slot = plotW / n;
  const barW = Math.max(3, Math.min(22, slot - 2));
  const y = (v: number) => pad.t + plotH * (1 - v / 100);
  const every = Math.ceil(n / 10);
  const h = hover !== null ? days[hover] : undefined;
  return (
    <figure>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={t('日別の完了率（下の表に同じ数値があります）', 'Completion rate per day (the same figures are in the table below)')}>
          {[0, 50, 100].map((g) => (
            <g key={g}>
              <line x1={pad.l} x2={W - pad.r} y1={y(g)} y2={y(g)} stroke="var(--line)" strokeWidth={1} />
              <text x={pad.l - 6} y={y(g)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="var(--muted)">{g}%</text>
            </g>
          ))}
          {days.map((d, i) => {
            const x = pad.l + slot * i + (slot - barW) / 2;
            const top = d.rate === null ? y(0) : y(d.rate);
            const height = Math.max(0, y(0) - top);
            const r = Math.min(4, barW / 2, height);
            return (
              <g key={d.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} aria-label={`${fmtDay(d.day, locale, { weekday: true })}: ${fmtRate(d.rate, locale)} (${d.done}/${d.total})`} style={{ outline: 'none' }}>
                {/* Hit target is the whole column, larger than the mark. */}
                <rect x={pad.l + slot * i} y={pad.t} width={slot} height={plotH} fill={hover === i ? 'var(--neutral-soft)' : 'transparent'} />
                {d.rate === null ? (
                  <text x={x + barW / 2} y={y(0) - 6} textAnchor="middle" fontSize={11} fill="var(--muted)">–</text>
                ) : (
                  <path d={`M ${x} ${y(0)} V ${top + r} Q ${x} ${top} ${x + r} ${top} H ${x + barW - r} Q ${x + barW} ${top} ${x + barW} ${top + r} V ${y(0)} Z`} fill="var(--info)" opacity={hover === null || hover === i ? 1 : 0.55} />
                )}
                {i % every === 0 && <text x={x + barW / 2} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--muted)">{Number(d.day.slice(5, 7))}/{Number(d.day.slice(8))}</text>}
              </g>
            );
          })}
        </svg>
        {h && (
          <div className="card pointer-events-none absolute right-2 top-1 px-2 py-1 text-xs" role="status">
            <span className="font-semibold">{fmtDay(h.day, locale, { weekday: true })}</span> ・ {fmtRate(h.rate, locale)} ・ {h.done}/{h.total}
          </div>
        )}
      </div>
      <figcaption className="mt-1 text-xs text-muted">{t('棒がない日（–）は対象作業がなかった日です。', 'A day without a bar (–) had no scheduled work.')}</figcaption>
      <details className="mt-2 text-sm">
        <summary className="min-h-9 cursor-pointer font-semibold">{t('表で見る', 'View as table')}</summary>
        <div className="scroll-x" tabIndex={0}>
          <table className="table">
            <thead><tr><th>{t('日付', 'Day')}</th><th className="!text-right">{t('完了', 'Done')}</th><th className="!text-right">{t('対象', 'Total')}</th><th className="!text-right">{t('完了率', 'Rate')}</th></tr></thead>
            <tbody>{days.map((d) => <tr key={d.day}><td>{fmtDay(d.day, locale, { weekday: true })}</td><td className="text-right tabular-nums">{d.done}</td><td className="text-right tabular-nums">{d.total}</td><td className="text-right tabular-nums">{fmtRate(d.rate, locale)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

function Tile({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-semibold text-muted">{label}</p>
      <p className="text-2xl font-extrabold tabular-nums">{value}</p>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}

export function ReportsScreen() {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const act = useAction();
  const zones = useOp('zones.list', {});
  const teams = useOp('teams.list');
  const [preset, setPreset] = useState<Preset>('this_month');
  const [custom, setCustom] = useState({ from: monthStart(me.today), to: me.today });
  const [zoneId, setZoneId] = useState('');
  const [teamId, setTeamId] = useState('');
  const range = useMemo(() => presetRange(preset, me.today, custom), [preset, me.today, custom]);
  const q = useOp('reports.summary', { ...range, zoneId: zoneId || undefined, teamId: teamId || undefined });
  const exportData = (dataset: 'tasks' | 'inspections' | 'improvements', format: 'csv' | 'json') =>
    act.run(async () => {
      const r = await port.call('reports.export', { ...range, zoneId: zoneId || undefined, teamId: teamId || undefined, dataset, format });
      downloadText(r.filename, r.mime, r.content);
    }, { ok: t('ファイルを出力しました', 'File exported') });
  const zoneName = zones.data?.find((z) => z.id === zoneId);
  const teamName = teams.data?.find((x) => x.id === teamId);

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('レポート', 'Reports')}
        sub={`${fmtDay(range.from, locale, { year: true })} – ${fmtDay(range.to, locale, { year: true })}${zoneName ? ` ・ ${zoneName.code} ${zoneName.name}` : ''}${teamName ? ` ・ ${teamName.name}` : ''} ・ ${me.org.name}`}
        actions={<Btn icon={<Printer size={16} aria-hidden />} onClick={() => window.print()}>{t('印刷 / PDF保存', 'Print / save as PDF')}</Btn>}
      />
      <Card className="no-print">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('期間', 'Period')}>{(id) => <select id={id} className="input !w-auto" value={preset} onChange={(e) => setPreset(e.target.value as Preset)}><option value="this_month">{t('今月', 'This month')}</option><option value="last_month">{t('先月', 'Last month')}</option><option value="last_7">{t('過去7日', 'Last 7 days')}</option><option value="last_30">{t('過去30日', 'Last 30 days')}</option><option value="custom">{t('期間を指定', 'Custom')}</option></select>}</Field>
          {preset === 'custom' && (
            <>
              <Field label={t('開始', 'From')}>{(id) => <input id={id} className="input" type="date" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} />}</Field>
              <Field label={t('終了', 'To')}>{(id) => <input id={id} className="input" type="date" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} />}</Field>
            </>
          )}
          <Field label={t('区画', 'Zone')}>{(id) => <select id={id} className="input !w-auto" value={zoneId} onChange={(e) => setZoneId(e.target.value)}><option value="">{t('すべて', 'All')}</option>{(zones.data ?? []).map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}</select>}</Field>
          <Field label={t('チーム', 'Team')}>{(id) => <select id={id} className="input !w-auto" value={teamId} onChange={(e) => setTeamId(e.target.value)}><option value="">{t('すべて', 'All')}</option>{(teams.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}</Field>
        </div>
      </Card>

      <QueryView q={q} rows={8}>
        {(s) => (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label={t('作業の実施率', 'Task completion')} value={fmtRate(s.tasks.rate, locale)} note={s.tasks.total === 0 ? t('対象作業なし', 'No scheduled work') : t(`${s.tasks.total}件中 ${s.tasks.done}件`, `${s.tasks.done} of ${s.tasks.total}`)} />
              <Tile label={t('未実施（未記録）', 'Not recorded')} value={s.tasks.missed} note={t(`スキップ ${s.tasks.skipped}件は分母から除外`, `${s.tasks.skipped} skipped are excluded`)} />
              <Tile label={t('点検でのNG', 'NG findings')} value={s.inspections.ng} note={t(`点検 ${s.inspections.count}回 ・ NG率 ${fmtRate(s.inspections.ngRate, locale)}`, `${s.inspections.count} inspections ・ NG rate ${fmtRate(s.inspections.ngRate, locale)}`)} />
              <Tile label={t('是正・改善', 'Improvements')} value={`${s.improvements.completed} / ${s.improvements.created}`} note={t('完了 / 新規登録（期間内）', 'completed / registered in period')} />
              <Tile label={t('未解決（現在）', 'Open now')} value={s.improvements.open} note={t(`うち期限超過 ${s.improvements.overdue}件`, `${s.improvements.overdue} overdue`)} />
              <Tile label={t('完了までの平均日数', 'Avg. days to close')} value={s.improvements.avgDaysToClose === null ? t('対象なし', 'n/a') : s.improvements.avgDaysToClose} />
              <Tile label={t('再発・再開', 'Recurrences')} value={s.improvements.recurrences} note={t('期間内に登録された再発・再開', 'registered in period')} />
            </div>

            <Card title={t('日別の実施率', 'Completion rate per day')}>
              {s.byDay.length === 0 ? <p className="text-sm text-muted">{t('この期間に対象作業はありません。', 'No scheduled work in this period.')}</p> : <DailyChart days={s.byDay} />}
            </Card>

            <Card title={t('区画別', 'By zone')} bodyClass="p-0">
              <div className="scroll-x" tabIndex={0}>
                <table className="table min-w-[640px]">
                  <thead><tr><th>{t('区画', 'Zone')}</th><th className="w-48">{t('実施率', 'Completion')}</th><th className="!text-right">{t('実施/対象', 'Done/total')}</th><th className="!text-right">NG</th><th className="!text-right">{t('新規の是正', 'New')}</th><th className="!text-right">{t('未解決', 'Open')}</th></tr></thead>
                  <tbody>
                    {s.byZone.map((z) => (
                      <tr key={z.zoneId}>
                        <td><span className="font-semibold">{z.code}</span> {z.name}</td>
                        <td><div className="flex items-center gap-2"><Meter value={z.rate} label={`${z.code} ${t('実施率', 'completion')}`} /><span className="w-16 shrink-0 text-right text-xs tabular-nums">{fmtRate(z.rate, locale)}</span></div></td>
                        <td className="text-right tabular-nums">{z.tasksDone}/{z.tasksTotal}</td>
                        <td className="text-right tabular-nums">{z.ng}</td>
                        <td className="text-right tabular-nums">{z.created}</td>
                        <td className="text-right tabular-nums">{z.open}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card title={t('分類別の是正・改善', 'Improvements by category')} bodyClass="p-0" className="print-break">
                {s.byCategory.length === 0 ? <p className="p-4 text-sm text-muted">{t('該当なし', 'None')}</p> : (
                  <table className="table"><thead><tr><th>{t('分類', 'Category')}</th><th className="!text-right">{t('新規', 'New')}</th><th className="!text-right">{t('完了', 'Completed')}</th></tr></thead>
                    <tbody>{s.byCategory.map((c) => <tr key={c.category}><td>{categoryLabel(c.category, locale)}</td><td className="text-right tabular-nums">{c.created}</td><td className="text-right tabular-nums">{c.completed}</td></tr>)}</tbody></table>
                )}
              </Card>
              {s.byMember && (
                <Card title={t('担当者別の実施（リーダー以上のみ表示）', 'By member (leaders and admins only)')} bodyClass="p-0">
                  {s.byMember.length === 0 ? <p className="p-4 text-sm text-muted">{t('該当なし', 'None')}</p> : (
                    <table className="table"><thead><tr><th>{t('担当', 'Member')}</th><th className="!text-right">{t('実施/対象', 'Done/total')}</th></tr></thead>
                      <tbody>{s.byMember.map((m) => <tr key={m.userId}><td>{m.name}</td><td className="text-right tabular-nums">{m.done}/{m.total}</td></tr>)}</tbody></table>
                  )}
                </Card>
              )}
            </div>
          </>
        )}
      </QueryView>

      <Card title={t('データ出力', 'Export')} className="no-print">
        <div className="space-y-2 text-sm">
          {(['tasks', 'inspections', 'improvements'] as const).map((d) => (
            <div key={d} className="flex flex-wrap items-center gap-2">
              <span className="w-36 font-semibold">{d === 'tasks' ? t('作業の記録', 'Task records') : d === 'inspections' ? t('点検の回答', 'Inspection answers') : t('是正・改善', 'Improvements')}</span>
              <Btn small busy={act.saving} icon={<Download size={14} aria-hidden />} onClick={() => exportData(d, 'csv')}>CSV</Btn>
              <Btn small busy={act.saving} icon={<Download size={14} aria-hidden />} onClick={() => exportData(d, 'json')}>JSON</Btn>
            </div>
          ))}
          <p className="text-xs text-muted">{t('CSVはUTF-8（BOM付き）で、数式として解釈されうるセルは無害化しています。氏名はリーダー・管理者の出力にのみ含まれます。出力は監査ログに記録されます。PDFは「印刷 / PDF保存」からブラウザの印刷機能で保存します（端末の日本語フォントを使うため文字化けしません）。', 'CSV is UTF-8 with BOM and cells that could be read as formulas are neutralised. Names are included only for leaders and admins. Exports are written to the audit log. For PDF use “Print / save as PDF” (the browser prints with the device’s fonts, so Japanese text is never garbled).')}</p>
        </div>
      </Card>
    </div>
  );
}
