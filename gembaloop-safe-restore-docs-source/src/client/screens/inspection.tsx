'use client';

import { AlertTriangle, ArrowLeft, Check, CheckCircle2, CloudOff, History, Minus, Save, Trash2, Wrench, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { deriveResult, type Answer, type Result, type TemplateItem } from '@/core/domain/rules';
import type { OpOutput } from '@/core/ops';
import { A, useAction, useApp, useOp, usePrefs, useRoute, useToasts } from '../app';
import { errorText, fmtDateTime, fmtDay, resultLabel } from '../labels';
import { callOrQueue } from '../outbox';
import { Badge, Btn, Card, cx, Dialog, Field, OverdueBadge, PageHeader, Photo, PhotoPicker, QueryView, StatusBadge } from '../ui';

type Detail = OpOutput<'inspections.get'>;
type Draft = Record<string, { result: Result | null; num: number | null; comment: string }>;
type SaveState = 'saved' | 'dirty' | 'saving' | 'queued';

const draftKey = (id: string) => `gl.draft.${id}`;
const toDraft = (items: TemplateItem[], answers: Answer[]): Draft => Object.fromEntries(items.map((it) => { const a = answers.find((x) => x.itemKey === it.key); return [it.key, { result: a?.result ?? null, num: a?.num ?? null, comment: a?.comment ?? '' }]; }));
const toAnswers = (d: Draft) => Object.entries(d).map(([itemKey, v]) => ({ itemKey, ...v }));

const PROBLEM: Record<string, [string, string]> = {
  missing: ['未入力です（必須）', 'Required: not answered'],
  comment_required: ['NGの場合はコメントが必要です', 'A comment is required for NG'],
  photo_required: ['NGの場合は写真が必要です', 'A photo is required for NG'],
  out_of_range: ['点数が範囲外です', 'Score is out of range'],
};

function ResultChip({ result }: { result: Result | null }) {
  const { locale } = usePrefs();
  // "Not answered" is its own state and is never shown as OK.
  if (result === null) return <Badge icon={<Minus size={12} aria-hidden />}>{resultLabel(null, locale)}</Badge>;
  return (
    <Badge tone={result === 'ok' ? 'ok' : result === 'ng' ? 'danger' : 'neutral'} icon={result === 'ok' ? <Check size={12} aria-hidden /> : result === 'ng' ? <AlertTriangle size={12} aria-hidden /> : <Minus size={12} aria-hidden />}>
      {resultLabel(result, locale)}
    </Badge>
  );
}

function ItemInput({ item, value, onChange, disabled }: { item: TemplateItem; value: Draft[string]; onChange: (v: Draft[string]) => void; disabled: boolean }) {
  const { t } = usePrefs();
  const na = value.result === 'na';
  const pressed = (r: Result) => (item.type === 'check' ? value.result === r : r === 'na' && na);
  const btn = (r: Result, label: string, tone: string) => (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={pressed(r)}
      onClick={() => onChange({ ...value, result: value.result === r ? null : r, num: r === 'na' ? null : value.num })}
      className={cx('btn min-w-16', pressed(r) && tone)}
    >
      {label}
    </button>
  );
  if (item.type === 'check') {
    return (
      <div className="flex flex-wrap gap-2" role="group" aria-label={item.label}>
        {btn('ok', 'OK', '!border-ok !bg-ok-soft !text-ok')}
        {btn('ng', 'NG', '!border-danger !bg-danger-soft !text-danger')}
        {btn('na', t('対象外', 'N/A'), '!border-line-strong !bg-neutral-soft')}
      </div>
    );
  }
  if (item.type === 'number') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input !w-32"
          type="number"
          inputMode="decimal"
          step="any"
          disabled={disabled || na}
          aria-label={`${item.label} (${item.unit ?? ''})`}
          value={value.num ?? ''}
          onChange={(e) => onChange({ ...value, result: null, num: e.target.value === '' ? null : Number(e.target.value) })}
        />
        <span className="text-sm text-muted">
          {item.unit}
          {(item.min !== undefined || item.max !== undefined) && ` (${t('基準', 'limit')} ${item.min ?? '−∞'}〜${item.max ?? '∞'})`}
        </span>
        {btn('na', t('対象外', 'N/A'), '!border-line-strong !bg-neutral-soft')}
      </div>
    );
  }
  const max = item.maxScore ?? 5;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`${item.label} (0–${max})`}>
      {Array.from({ length: max + 1 }, (_, n) => (
        <button key={n} type="button" disabled={disabled || na} aria-pressed={value.num === n && !na} onClick={() => onChange({ ...value, result: null, num: value.num === n ? null : n })} className={cx('btn !min-w-11 !px-0', value.num === n && !na && 'btn-primary')}>
          {n}
        </button>
      ))}
      {btn('na', t('対象外', 'N/A'), '!border-line-strong !bg-neutral-soft')}
    </div>
  );
}

function Runner({ d }: { d: Detail }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const route = useRoute();
  const { push } = useToasts();
  const act = useAction();
  const insp = d.inspection;
  const submitted = insp.status === 'submitted';
  const [correcting, setCorrecting] = useState(false);
  const [reason, setReason] = useState('');
  const editable = d.mayEdit && (!submitted || correcting);
  const [draft, setDraft] = useState<Draft>(() => toDraft(d.items, d.answers));
  const [state, setState] = useState<SaveState>('saved');
  const [problems, setProblems] = useState<Record<string, string[]>>({});
  // A submitted checklist opens on its first NG item (that is what people come back to look at).
  const [selected, setSelected] = useState<string>(() => (submitted ? d.items.find((it) => insp.summary.results?.[it.key] === 'ng')?.key : undefined) ?? d.items[0]?.key ?? '');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const photos = useOp('attachments.list', { ownerType: 'inspection', ownerId: insp.id });
  const upload = useAction();

  // Restore unsaved answers kept on this device (reload while offline, crashed tab, …).
  useEffect(() => {
    if (submitted) return;
    try {
      const raw = localStorage.getItem(draftKey(insp.id));
      if (raw) {
        setDraft((cur) => ({ ...cur, ...(JSON.parse(raw) as Draft) }));
        setState('dirty');
      }
    } catch {
      // ignore unreadable local copy
    }
  }, [insp.id, submitted]);

  const change = (key: string, v: Draft[string]) => {
    setDraft((cur) => {
      const next = { ...cur, [key]: v };
      if (!submitted) localStorage.setItem(draftKey(insp.id), JSON.stringify(next));
      return next;
    });
    setState('dirty');
    setProblems((p) => ({ ...p, [key]: [] }));
  };

  const results = useMemo(() => Object.fromEntries(d.items.map((it) => [it.key, deriveResult(it, draft[it.key] ?? { result: null, num: null })])), [d.items, draft]);
  const answered = d.items.filter((it) => results[it.key] !== null).length;
  const ngCount = d.items.filter((it) => results[it.key] === 'ng').length;

  const save = async () => {
    setState('saving');
    const r = await act.run(async () => callOrQueue(port, me.user.id, 'inspections.saveDraft', { id: insp.id, version: insp.version, answers: toAnswers(draft) }, `${t('点検の下書き', 'Checklist draft')}: ${insp.templateName}`), { silent: true });
    if (!r) return setState('dirty');
    if (r.queued) {
      setState('queued');
      push('info', t('端末に保存しました（未送信）。接続が戻ると送信します', 'Kept on this device (not sent yet). It will be sent when the connection returns'));
    } else {
      localStorage.removeItem(draftKey(insp.id));
      setState('saved');
    }
  };

  const submit = async () => {
    setState('saving');
    const r = await act.run(() => port.call('inspections.submit', { id: insp.id, version: insp.version, answers: toAnswers(draft) }), { silent: true });
    if (!r) {
      setState('dirty');
      return;
    }
    localStorage.removeItem(draftKey(insp.id));
    setState('saved');
    push('ok', r.raised.length > 0 ? t(`点検を完了しました。NG ${r.summary.ng}件を是正・改善に登録しました`, `Check completed. ${r.summary.ng} NG item(s) were registered as improvements`) : t('点検を完了しました', 'Check completed'));
  };

  const correct = async () => {
    const r = await act.run(() => port.call('inspections.correct', { id: insp.id, version: insp.version, reason, answers: toAnswers(draft) }), { ok: t('訂正を記録しました', 'Correction recorded'), silent: true });
    if (r) {
      setCorrecting(false);
      setReason('');
    }
  };

  // Show which items block the submission, in the user's language.
  useEffect(() => {
    const list = act.error?.detail?.problems as { itemKey: string; problem: string }[] | undefined;
    if (!act.error) return;
    if (!list) {
      push('danger', errorText(act.error, locale));
      return;
    }
    const map: Record<string, string[]> = {};
    for (const p of list) (map[p.itemKey] ??= []).push((PROBLEM[p.problem] ?? [p.problem, p.problem])[locale === 'ja' ? 0 : 1]);
    setProblems(map);
    const first = list[0]?.itemKey;
    if (first) setSelected(first);
    push('danger', t(`${list.length}件の項目を確認してください`, `Please check ${list.length} item(s)`));
  }, [act.error, locale, push, t]);

  const addPhoto = (itemKey: string, file: File) => upload.run(() => port.upload({ ownerType: 'inspection', ownerId: insp.id, kind: 'evidence', itemKey, file }), { ok: t('写真を追加しました', 'Photo added') });
  const removePhoto = (id: string) => upload.run(() => port.call('attachments.delete', { id }));
  const raise = (itemKey: string) => upload.run(() => port.call('inspections.raise', { id: insp.id, itemKey }), { ok: t('是正・改善に登録しました', 'Registered as an improvement') });

  const item = d.items.find((it) => it.key === selected);
  const detail = (it: TemplateItem) => {
    const v = draft[it.key] ?? { result: null, num: null, comment: '' };
    const itemPhotos = (photos.data ?? []).filter((p) => p.itemKey === it.key);
    const raised = d.raised.find((r) => r.sourceItemKey === it.key);
    const errs = problems[it.key] ?? [];
    return (
      <div className="space-y-3">
        {it.hint && <p className="text-sm text-muted">{it.hint}</p>}
        <ItemInput item={it} value={v} onChange={(nv) => change(it.key, nv)} disabled={!editable} />
        {errs.map((e) => (
          <p key={e} role="alert" className="text-sm font-semibold text-danger">
            {e}
          </p>
        ))}
        <Field label={<>{t('コメント・気づき', 'Comment')}{it.commentOnNg && <span className="ml-1 font-normal">{t('（NG時は必須）', '(required for NG)')}</span>}</>}>
          {(id) => <textarea id={id} className="input" maxLength={2000} disabled={!editable} value={v.comment} onChange={(e) => change(it.key, { ...v, comment: e.target.value })} placeholder={t('状況を入力…', 'Describe what you found…')} />}
        </Field>
        <div>
          <p className="label">{t('写真', 'Photos')}{it.photoOnNg && <span className="ml-1 font-normal">{t('（NG時は必須）', '(required for NG)')}</span>}</p>
          <div className="flex flex-wrap items-center gap-2">
            {itemPhotos.map((p) => (
              <div key={p.id} className="relative">
                <Photo id={p.id} alt={t(`${it.label} の写真`, `Photo for ${it.label}`)} className="h-20 w-28 rounded-lg border border-line" />
                {editable && (
                  <button type="button" className="absolute -right-2 -top-2 rounded-full border border-line bg-panel p-1" aria-label={t('写真を削除', 'Delete photo')} onClick={() => removePhoto(p.id)}>
                    <X size={13} aria-hidden />
                  </button>
                )}
              </div>
            ))}
            {editable && !submitted && <PhotoPicker busy={upload.saving} onPick={(f) => addPhoto(it.key, f)} />}
          </div>
        </div>
        {raised ? (
          <A to={`/improvements/${raised.id}`} className="flex min-h-11 items-center gap-2 rounded-lg border border-line bg-panel2 px-3 text-sm">
            <Wrench size={15} aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              {t('是正・改善', 'Improvement')} #{raised.seq} {raised.title}
            </span>
            <StatusBadge status={raised.status} />
          </A>
        ) : (
          d.mayEdit && results[it.key] === 'ng' && (
            <Btn small icon={<Wrench size={15} aria-hidden />} busy={act.saving} onClick={() => raise(it.key)}>
              {d.settings.autoRaiseOnNg && !submitted ? t('今すぐ是正に登録（完了時にも自動登録されます）', 'Register now (also done automatically on completion)') : t('是正・改善に登録', 'Register as improvement')}
            </Btn>
          )
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-24 lg:pb-20">
      <PageHeader
        back={
          <A to="/tasks" className="mb-1 inline-flex min-h-9 items-center gap-1 text-sm text-muted">
            <ArrowLeft size={15} aria-hidden />
            {t('作業・点検へ戻る', 'Back to tasks')}
          </A>
        }
        title={
          <>
            {insp.zoneCode && <span className="mr-2 text-muted">{insp.zoneCode}</span>}
            {insp.templateName}
          </>
        }
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <span>v{insp.templateVersion}</span>
            {insp.zoneName && <span>{insp.zoneName}</span>}
            {d.occurrence && <span>{d.occurrence.title} ・ {fmtDay(d.occurrence.day, locale, { weekday: true })}</span>}
            <span>{t('記録者', 'By')}: {insp.startedByName ?? '—'}</span>
            {submitted ? <Badge tone="ok" icon={<CheckCircle2 size={13} aria-hidden />}>{t('提出済み', 'Submitted')} {fmtDateTime(insp.submittedAt, locale, me.org.timezone)}</Badge> : <Badge tone="warn">{t('下書き', 'Draft')}</Badge>}
          </span>
        }
        actions={
          <Badge tone={answered === d.items.length ? 'ok' : 'neutral'}>
            {t('進捗', 'Progress')} {answered} / {d.items.length}
            {ngCount > 0 && ` ・ NG ${ngCount}`}
          </Badge>
        }
      />

      {submitted && (
        <Card title={<span className="flex items-center gap-2"><CheckCircle2 size={16} className="text-ok" aria-hidden />{t('完了サマリー', 'Summary')}</span>}>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span>{t('完了', 'Completed')}: {fmtDateTime(insp.submittedAt, locale, me.org.timezone)}</span>
            <span>{t('実施者', 'By')}: {insp.startedByName ?? '—'}</span>
            <span className="font-semibold">
              {t('結果', 'Result')}: OK {insp.summary.ok ?? 0} ・ NG {insp.summary.ng ?? 0} ・ {t('対象外', 'N/A')} {insp.summary.na ?? 0}
              {(insp.summary.unanswered ?? 0) > 0 && <> ・ {t('未入力（任意項目）', 'Not answered (optional)')} {insp.summary.unanswered}</>}
              {insp.summary.maxScore ? <> ・ {t('採点', 'Score')} {insp.summary.score}/{insp.summary.maxScore}</> : null}
            </span>
          </p>
          {d.raised.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {d.raised.map((r) => (
                <li key={r.id}>
                  <A to={`/improvements/${r.id}`} className="flex min-h-11 flex-wrap items-center gap-2 rounded-lg border border-line px-3 hover:bg-panel2">
                    <Wrench size={15} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{t('登録された是正・改善', 'Registered improvement')} #{r.seq} {r.title}</span>
                    <StatusBadge status={r.status} />
                  </A>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {d.carryOver.length > 0 && (
        <Card title={<span className="flex items-center gap-2"><History size={16} aria-hidden />{t('この区画で未解決の是正・改善（前回からの引き継ぎ）', 'Open improvements in this zone (carried over)')}</span>} bodyClass="p-0">
          <ul className="divide-y divide-line text-sm">
            {d.carryOver.map((c) => (
              <li key={c.id}>
                <A to={`/improvements/${c.id}`} className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2 hover:bg-panel2">
                  <span className="min-w-0 flex-1 truncate">#{c.seq} {c.title}</span>
                  {c.recurrence && <Badge tone="warn">{t('再発', 'Recurrence')}</Badge>}
                  {c.overdue && <OverdueBadge />}
                  <StatusBadge status={c.status} />
                </A>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <Card title={t('チェック項目', 'Items')} bodyClass="p-0">
          <ol className="divide-y divide-line">
            {d.items.map((it, idx) => (
              <li key={it.key} className={cx(selected === it.key && 'lg:bg-accent-soft/40')}>
                <button type="button" className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left" aria-expanded={selected === it.key} aria-controls={`item-${it.key}`} onClick={() => setSelected(it.key)}>
                  <span className="w-6 shrink-0 text-sm tabular-nums text-muted">{idx + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{it.label}</span>
                    {!it.required && <span className="ml-2 text-xs text-muted">{t('任意', 'optional')}</span>}
                    {(problems[it.key]?.length ?? 0) > 0 && <span className="ml-2 text-xs font-bold text-danger">{t('要確認', 'check')}</span>}
                  </span>
                  <ResultChip result={results[it.key] ?? null} />
                </button>
                {/* Small screens: the selected item expands in place. Large screens use the panel on the right. */}
                {selected === it.key && (
                  <div id={`item-${it.key}`} className="border-t border-line bg-panel2 p-4 lg:hidden">
                    {detail(it)}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </Card>
        <div className="hidden lg:block">
          {item && (
            <Card title={<span className="flex items-center gap-2">{item.label}<ResultChip result={results[item.key] ?? null} /></span>}>{detail(item)}</Card>
          )}
        </div>
      </div>

      {submitted && d.revisions.length > 0 && (
        <Card title={t('訂正履歴', 'Correction history')} bodyClass="p-0">
          <ul className="divide-y divide-line text-sm">
            {d.revisions.map((r) => (
              <li key={r.id} className="px-4 py-2">
                <span className="font-semibold">{fmtDateTime(r.at, locale, me.org.timezone)}</span> {r.actorName ?? '—'}: {r.reason}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="no-print fixed inset-x-0 bottom-14 z-20 border-t border-line bg-panel px-3 py-2 lg:bottom-0 lg:left-56 lg:px-6">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-sm" role="status" aria-live="polite">
            {state === 'saved' && port.kind === 'http' && <><CheckCircle2 size={16} className="text-ok" aria-hidden />{submitted ? t('提出済み（サーバーに保存）', 'Submitted (saved on the server)') : t('サーバーに保存済み', 'Saved on the server')}</>}
            {state === 'saved' && port.kind === 'demo' && <><CheckCircle2 size={16} className="text-ok" aria-hidden />{submitted ? t('提出済み（このブラウザに保存）', 'Submitted (saved in this browser)') : t('このブラウザに保存済み', 'Saved in this browser')}</>}
            {state === 'dirty' && <><AlertTriangle size={16} className="text-warn" aria-hidden />{t('未保存の変更があります', 'Unsaved changes')}</>}
            {state === 'saving' && t('保存中…', 'Saving…')}
            {state === 'queued' && <><CloudOff size={16} className="text-warn" aria-hidden />{t('端末に保存（未送信）', 'On this device only (not sent)')}</>}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {!submitted && d.mayEdit && (
              <>
                <Btn ghost danger icon={<Trash2 size={16} aria-hidden />} onClick={() => setConfirmDiscard(true)}>{t('破棄', 'Discard')}</Btn>
                <Btn icon={<Save size={16} aria-hidden />} busy={act.saving && state === 'saving'} onClick={save}>{t('下書き保存', 'Save draft')}</Btn>
                <Btn primary icon={<Check size={16} aria-hidden />} busy={act.saving && state === 'saving'} onClick={submit}>{t('点検を完了', 'Complete check')}</Btn>
              </>
            )}
            {submitted && d.mayEdit && !correcting && <Btn onClick={() => setCorrecting(true)}>{t('訂正する', 'Correct')}</Btn>}
            {correcting && (
              <>
                <input className="input !w-64" aria-label={t('訂正理由', 'Reason for correction')} placeholder={t('訂正理由（必須）', 'Reason (required)')} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
                <Btn onClick={() => { setCorrecting(false); setDraft(toDraft(d.items, d.answers)); setState('saved'); }}>{t('やめる', 'Cancel')}</Btn>
                <Btn primary busy={act.saving} disabled={reason.trim() === ''} onClick={correct}>{t('訂正を保存', 'Save correction')}</Btn>
              </>
            )}
            {submitted && !correcting && <A to="/tasks" className="btn btn-primary">{t('閉じる', 'Close')}</A>}
          </div>
        </div>
      </div>

      <Dialog open={confirmDiscard} onClose={() => setConfirmDiscard(false)} title={t('下書きを破棄しますか？', 'Discard this draft?')} footer={<><Btn onClick={() => setConfirmDiscard(false)}>{t('キャンセル', 'Cancel')}</Btn><Btn danger busy={act.saving} onClick={async () => { const r = await upload.run(() => port.call('inspections.discard', { id: insp.id })); if (r) { localStorage.removeItem(draftKey(insp.id)); route.go('/tasks'); } }}>{t('破棄する', 'Discard')}</Btn></>}>
        <p className="text-sm">{t('入力した回答と写真は削除されます。作業はもう一度開始できます。', 'Answers and photos will be deleted. The task can be started again.')}</p>
      </Dialog>
    </div>
  );
}

export function InspectionScreen({ id }: { id: string }) {
  const q = useOp('inspections.get', { id });
  // Re-mount the runner when the server version changes (after save / conflict reload) so local state follows the server.
  return <QueryView q={q} rows={8}>{(d) => <Runner key={`${d.inspection.id}:${d.inspection.status}`} d={d} />}</QueryView>;
}
