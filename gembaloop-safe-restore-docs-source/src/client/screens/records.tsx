'use client';

import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { addDays } from '@/core/domain/dates';
import { can } from '@/core/domain/rules';
import type { ReviewRow } from '@/core/ops/records';
import { A, useAction, useApp, useOp, usePrefs, useRoute } from '../app';
import { fmtDateTime, fmtDay, taskKindLabel } from '../labels';
import { Badge, Btn, Card, Dialog, Empty, Field, PageHeader, Pager, Photo, QueryView, Seg, StatusBadge } from '../ui';

type Tab = 'photos' | 'inspections' | 'tasks' | 'reviews';

function useZoneFilter() {
  const { t } = usePrefs();
  const zones = useOp('zones.list', {});
  const [zoneId, setZoneId] = useState('');
  const el = (
    <select className="input !w-auto" aria-label={t('区画で絞り込み', 'Filter by zone')} value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
      <option value="">{t('すべての区画', 'All zones')}</option>
      {(zones.data ?? []).map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}
    </select>
  );
  return { zoneId: zoneId || undefined, el };
}

function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (v: { from: string; to: string }) => void }) {
  const { t } = usePrefs();
  return (
    <>
      <input className="input !w-auto" type="date" aria-label={t('開始日', 'From')} value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value, to })} />
      <span aria-hidden>–</span>
      <input className="input !w-auto" type="date" aria-label={t('終了日', 'To')} value={to} min={from || undefined} onChange={(e) => onChange({ from, to: e.target.value })} />
    </>
  );
}

function Photos() {
  const { t, locale } = usePrefs();
  const { me } = useApp();
  const zf = useZoneFilter();
  const [range, setRange] = useState({ from: '', to: '' });
  const [paired, setPaired] = useState(false);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [zf.zoneId, range, paired]);
  const q = useOp('photos.byImprovement', { zoneId: zf.zoneId, from: range.from || undefined, to: range.to || undefined, pairedOnly: paired, page, pageSize: 10 });
  return (
    <Card title={t('写真（Before / After 比較）', 'Photos (before / after)')} bodyClass="p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        {zf.el}
        <DateRange {...range} onChange={setRange} />
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={paired} onChange={(e) => setPaired(e.target.checked)} />{t('Before と After が揃ったものだけ', 'Only with both before and after')}</label>
      </div>
      <QueryView q={q}>
        {(l) => l.total === 0 ? <Empty title={t('写真はまだありません', 'No photos yet')} hint={t('是正・改善の詳細画面で Before / After の写真を追加できます。', 'Add before / after photos on an improvement’s detail screen.')} /> : (
          <>
            <ul className="divide-y divide-line">
              {l.data.map((r) => (
                <li key={r.id} className="p-4">
                  <A to={`/improvements/${r.id}`} className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold hover:underline">
                    <span className="text-muted">#{r.seq}</span>{r.title}{r.zoneCode && <Badge>{r.zoneCode}</Badge>}<StatusBadge status={r.status} />
                    <span className="ml-auto text-xs font-normal text-muted">{fmtDateTime(r.lastAt, locale, me.org.timezone)}</span>
                  </A>
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <figure>
                      <figcaption className="label">{t('改善前', 'Before')}</figcaption>
                      <div className="flex flex-wrap gap-2">{r.before.length === 0 ? <span className="text-xs text-muted">{t('なし', 'none')}</span> : r.before.map((id) => <Photo key={id} id={id} alt={t(`#${r.seq} 改善前`, `#${r.seq} before`)} className="aspect-[4/3] w-full max-w-64 rounded-lg border border-line" />)}</div>
                    </figure>
                    <ArrowRight size={20} className="text-muted" aria-hidden />
                    <figure>
                      <figcaption className="label">{t('改善後', 'After')}</figcaption>
                      <div className="flex flex-wrap gap-2">{r.after.length === 0 ? <span className="text-xs text-muted">{t('まだありません', 'not yet')}</span> : r.after.map((id) => <Photo key={id} id={id} alt={t(`#${r.seq} 改善後`, `#${r.seq} after`)} className="aspect-[4/3] w-full max-w-64 rounded-lg border border-line" />)}</div>
                    </figure>
                  </div>
                </li>
              ))}
            </ul>
            <div className="px-3"><Pager page={l.page} pageSize={l.pageSize} total={l.total} onPage={setPage} /></div>
          </>
        )}
      </QueryView>
    </Card>
  );
}

function Inspections() {
  const { t, locale } = usePrefs();
  const { me } = useApp();
  const zf = useZoneFilter();
  const templates = useOp('templates.list', { includeArchived: true });
  const [templateId, setTemplateId] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  const [ngOnly, setNgOnly] = useState(false);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [zf.zoneId, templateId, range, ngOnly]);
  const q = useOp('inspections.list', { zoneId: zf.zoneId, templateId: templateId || undefined, from: range.from || undefined, to: range.to || undefined, ngOnly, page, pageSize: 25 });
  return (
    <Card title={t('点検の記録', 'Inspection records')} bodyClass="p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        {zf.el}
        <select className="input !w-auto" aria-label={t('チェックリストで絞り込み', 'Filter by checklist')} value={templateId} onChange={(e) => setTemplateId(e.target.value)}><option value="">{t('すべてのチェックリスト', 'All checklists')}</option>{(templates.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <DateRange {...range} onChange={setRange} />
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={ngOnly} onChange={(e) => setNgOnly(e.target.checked)} />{t('NGありのみ', 'With NG only')}</label>
      </div>
      <QueryView q={q}>
        {(l) => l.total === 0 ? <Empty title={t('該当する点検記録はありません', 'No inspection matches')} /> : (
          <>
            <div className="scroll-x" tabIndex={0}>
              <table className="table min-w-[720px]">
                <thead><tr><th>{t('日時', 'When')}</th><th>{t('チェックリスト', 'Checklist')}</th><th>{t('区画', 'Zone')}</th><th>{t('記録者', 'By')}</th><th>{t('結果', 'Result')}</th></tr></thead>
                <tbody>
                  {l.data.map((s) => (
                    <tr key={s.id}>
                      <td className="tabular-nums">{fmtDateTime(s.submittedAt ?? s.startedAt, locale, me.org.timezone)}</td>
                      <td><A to={`/inspections/${s.id}`} className="font-semibold hover:underline">{s.templateName}</A> <span className="text-xs text-muted">v{s.templateVersion}</span></td>
                      <td>{s.zoneCode ?? '—'}</td>
                      <td>{s.startedByName ?? '—'}</td>
                      <td>{s.status === 'draft' ? <Badge tone="warn">{t('下書き', 'Draft')}</Badge> : (s.summary.ng ?? 0) > 0 ? <Badge tone="danger">NG {s.summary.ng}</Badge> : <Badge tone="ok">OK {s.summary.ok ?? 0}</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-3"><Pager page={l.page} pageSize={l.pageSize} total={l.total} onPage={setPage} /></div>
          </>
        )}
      </QueryView>
    </Card>
  );
}

function Tasks() {
  const { t, locale } = usePrefs();
  const { me } = useApp();
  const zf = useZoneFilter();
  const [range, setRange] = useState({ from: addDays(me.today, -30), to: me.today });
  const [only, setOnly] = useState<'all' | 'missed'>('all');
  const valid = range.from !== '' && range.to !== '' && range.from <= range.to;
  const q = useOp('occurrences.list', { from: range.from || me.today, to: range.to || me.today, zoneId: zf.zoneId }, { enabled: valid });
  return (
    <Card title={t('作業の記録', 'Task records')} bodyClass="p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        {zf.el}
        <DateRange {...range} onChange={setRange} />
        <Seg label={t('表示', 'Show')} value={only} onChange={setOnly} options={[{ value: 'all', label: t('すべて', 'All') }, { value: 'missed', label: t('未記録のみ', 'Not recorded') }]} />
        <span className="text-xs text-muted">{t('最大63日', 'Up to 63 days')}</span>
      </div>
      <QueryView q={q}>
        {(rows) => {
          const list = (only === 'missed' ? rows.filter((r) => r.missed) : rows).slice().reverse();
          return list.length === 0 ? <Empty title={t('該当する記録はありません', 'No record matches')} /> : (
            <div className="scroll-x" tabIndex={0}>
              <table className="table min-w-[720px]">
                <thead><tr><th>{t('日付', 'Day')}</th><th>{t('作業', 'Task')}</th><th>{t('区画', 'Zone')}</th><th>{t('担当', 'Assigned')}</th><th>{t('状態', 'Status')}</th><th>{t('記録日時', 'Recorded')}</th></tr></thead>
                <tbody>
                  {list.map((o) => (
                    <tr key={o.id}>
                      <td className="tabular-nums">{fmtDay(o.day, locale, { weekday: true })}</td>
                      <td>{o.inspectionId ? <A to={`/inspections/${o.inspectionId}`} className="font-semibold hover:underline">{o.title}</A> : <span className="font-semibold">{o.title}</span>} <span className="text-xs text-muted">{taskKindLabel(o.kind, locale)}</span></td>
                      <td>{o.zoneCode ?? '—'}</td>
                      <td>{o.assignees.map((a) => a.name).join(' / ') || '—'}</td>
                      <td>{o.status === 'done' ? <Badge tone="ok">{t('完了', 'Done')}</Badge> : o.status === 'skipped' ? <Badge>{t('スキップ', 'Skipped')}</Badge> : o.missed ? <Badge tone="danger">{t('未記録', 'Not recorded')}</Badge> : <Badge>{t('予定', 'Planned')}</Badge>}</td>
                      <td className="tabular-nums">{fmtDateTime(o.completedAt, locale, me.org.timezone)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }}
      </QueryView>
    </Card>
  );
}

function ReviewDialog({ row, kind, open, onClose }: { row: ReviewRow | null; kind: 'plan' | 'retro'; open: boolean; onClose: () => void }) {
  const { port } = useApp();
  const { t } = usePrefs();
  const zones = useOp('zones.list', {}, { enabled: open });
  const act = useAction();
  const blank = { title: '', periodStart: '', periodEnd: '', zoneId: '', goals: '', wentWell: '', problems: '', nextActions: '' };
  const [f, setF] = useState(blank);
  useEffect(() => {
    setF(row ? { title: row.title, periodStart: row.periodStart ?? '', periodEnd: row.periodEnd ?? '', zoneId: row.zoneId ?? '', goals: row.body.goals ?? '', wentWell: row.body.wentWell ?? '', problems: row.body.problems ?? '', nextActions: row.body.nextActions ?? '' } : blank);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the dialog target changes
  }, [row, open]);
  const set = (k: keyof typeof f, v: string) => setF((c) => ({ ...c, [k]: v }));
  const k = row?.kind ?? kind;
  const save = async () => {
    const r = await act.run(() => port.call('reviews.save', { id: row?.id, version: row?.version, kind: k, title: f.title, periodStart: f.periodStart || null, periodEnd: f.periodEnd || null, zoneId: f.zoneId || null, body: { goals: f.goals, wentWell: f.wentWell, problems: f.problems, nextActions: f.nextActions } }), { ok: t('保存しました', 'Saved') });
    if (r) onClose();
  };
  const area = (key: 'goals' | 'wentWell' | 'problems' | 'nextActions', label: string) => <Field label={label}>{(id) => <textarea id={id} className="input" maxLength={4000} value={f[key]} onChange={(e) => set(key, e.target.value)} />}</Field>;
  return (
    <Dialog open={open} onClose={onClose} wide title={k === 'plan' ? t('改善計画', 'Improvement plan') : t('振り返り', 'Retrospective')} footer={<>{row && <Btn danger className="mr-auto" icon={<Trash2 size={15} aria-hidden />} onClick={() => { if (window.confirm(t('削除しますか？', 'Delete this entry?'))) void act.run(() => port.call('reviews.delete', { id: row.id })).then((r) => r && onClose()); }}>{t('削除', 'Delete')}</Btn>}<Btn onClick={onClose}>{t('キャンセル', 'Cancel')}</Btn><Btn primary busy={act.saving} disabled={f.title.trim() === ''} onClick={save}>{t('保存', 'Save')}</Btn></>}>
      <div className="space-y-3">
        <Field label={t('タイトル', 'Title')}>{(id) => <input id={id} className="input" maxLength={160} value={f.title} onChange={(e) => set('title', e.target.value)} />}</Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label={t('期間（開始）', 'Period start')}>{(id) => <input id={id} className="input" type="date" value={f.periodStart} onChange={(e) => set('periodStart', e.target.value)} />}</Field>
          <Field label={t('期間（終了）', 'Period end')}>{(id) => <input id={id} className="input" type="date" value={f.periodEnd} onChange={(e) => set('periodEnd', e.target.value)} />}</Field>
          <Field label={t('区画', 'Zone')}>{(id) => <select id={id} className="input" value={f.zoneId} onChange={(e) => set('zoneId', e.target.value)}><option value="">{t('全体', 'Whole site')}</option>{(zones.data ?? []).map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}</select>}</Field>
        </div>
        {area('goals', t('ねらい・目標', 'Goals'))}
        {k === 'retro' && area('wentWell', t('うまくいったこと', 'What went well'))}
        {k === 'retro' && area('problems', t('課題・再発したこと', 'Problems / recurrences'))}
        {area('nextActions', t('次にやること', 'Next actions'))}
      </div>
    </Dialog>
  );
}

function Reviews() {
  const { t, locale } = usePrefs();
  const { me } = useApp();
  const staff = can.manageWork({ id: me.user.id, role: me.user.role, name: me.user.name });
  const q = useOp('reviews.list', {});
  const [edit, setEdit] = useState<{ row: ReviewRow | null; kind: 'plan' | 'retro' } | null>(null);
  return (
    <Card title={t('改善計画・振り返り', 'Plans & retrospectives')} bodyClass="p-0" actions={staff ? <><Btn small icon={<Plus size={14} aria-hidden />} onClick={() => setEdit({ row: null, kind: 'plan' })}>{t('計画', 'Plan')}</Btn><Btn small icon={<Plus size={14} aria-hidden />} onClick={() => setEdit({ row: null, kind: 'retro' })}>{t('振り返り', 'Retro')}</Btn></> : undefined}>
      <QueryView q={q}>
        {(rows) => rows.length === 0 ? <Empty title={t('まだ記録がありません', 'Nothing recorded yet')} hint={t('月ごとの重点（計画）と、やってみた結果（振り返り）を残すと、再発や未解決の傾向を次の計画に活かせます。', 'Record a monthly focus (plan) and what happened (retro) so recurrences and open issues feed the next plan.')} /> : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={r.kind === 'plan' ? 'info' : 'ok'}>{r.kind === 'plan' ? t('計画', 'Plan') : t('振り返り', 'Retro')}</Badge>
                  <span className="font-semibold">{r.title}</span>
                  {r.zoneCode && <Badge>{r.zoneCode}</Badge>}
                  <span className="text-xs text-muted">{r.periodStart || r.periodEnd ? `${fmtDay(r.periodStart, locale, { year: true })} – ${fmtDay(r.periodEnd, locale, { year: true })}` : ''} ・ {r.createdByName ?? '—'}</span>
                  {staff && <Btn small className="ml-auto" onClick={() => setEdit({ row: r, kind: r.kind })}>{t('編集', 'Edit')}</Btn>}
                </div>
                <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
                  {([['goals', t('ねらい', 'Goals')], ['wentWell', t('うまくいったこと', 'Went well')], ['problems', t('課題', 'Problems')], ['nextActions', t('次にやること', 'Next')]] as const).filter(([k]) => r.body[k]).map(([k, label]) => (
                    <div key={k}><dt className="text-xs font-semibold text-muted">{label}</dt><dd className="whitespace-pre-wrap break-words">{r.body[k]}</dd></div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <ReviewDialog row={edit?.row ?? null} kind={edit?.kind ?? 'plan'} open={edit !== null} onClose={() => setEdit(null)} />
    </Card>
  );
}

export function RecordsScreen() {
  const { t } = usePrefs();
  const route = useRoute();
  const tab = (['photos', 'inspections', 'tasks', 'reviews'] as Tab[]).find((x) => x === route.segments[1]) ?? 'photos';
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('写真・記録', 'Photos & records')}
        sub={t('写真の比較、点検・作業の履歴、改善計画と振り返り。是正・改善の履歴は「是正・改善 → 一覧」で検索できます。', 'Photo comparison, inspection / task history, plans and retrospectives. Search improvement history under “Improvements → List”.')}
        actions={<Seg label={t('表示', 'View')} value={tab} onChange={(v) => route.go(`/records/${v}`, { replace: true })} options={[{ value: 'photos', label: t('写真', 'Photos') }, { value: 'inspections', label: t('点検', 'Inspections') }, { value: 'tasks', label: t('作業', 'Tasks') }, { value: 'reviews', label: t('計画・振り返り', 'Plans & retros') }]} />}
      />
      {tab === 'photos' && <Photos />}
      {tab === 'inspections' && <Inspections />}
      {tab === 'tasks' && <Tasks />}
      {tab === 'reviews' && <Reviews />}
    </div>
  );
}
