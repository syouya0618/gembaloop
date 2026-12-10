'use client';

import { ArrowDown, ArrowLeft, ArrowUp, Copy, Plus, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { can, type TemplateItem } from '@/core/domain/rules';
import type { OpOutput } from '@/core/ops';
import { A, useAction, useApp, useOp, usePrefs, useRoute } from '../app';
import { categoryLabel, fmtDateTime } from '../labels';
import { Badge, Btn, Card, Field, PageHeader, QueryView } from '../ui';

type Loaded = OpOutput<'templates.get'>;
const CATS = ['5s', 'cleaning', 'equipment', 'safety', 'quality', 'other'] as const;
const newKey = () => `i${Math.random().toString(36).slice(2, 10)}`;
const blankItem = (): TemplateItem => ({ key: newKey(), label: '', type: 'check', required: true, commentOnNg: true, photoOnNg: false });

function Editor({ loaded }: { loaded: Loaded | null }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const route = useRoute();
  const act = useAction();
  const staff = can.manageWork({ id: me.user.id, role: me.user.role, name: me.user.name });
  const tpl = loaded?.template ?? null;
  const [name, setName] = useState(tpl?.name ?? '');
  const [category, setCategory] = useState<(typeof CATS)[number]>(tpl?.category ?? '5s');
  const [items, setItems] = useState<TemplateItem[]>(tpl?.draft.items ?? [blankItem()]);
  const [autoRaise, setAutoRaise] = useState(tpl?.draft.settings?.autoRaiseOnNg ?? true);
  const ro = !staff || Boolean(tpl?.archived);
  const upd = (i: number, patch: Partial<TemplateItem>) => setItems((cur) => cur.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const move = (i: number, d: number) => setItems((cur) => { const j = i + d; if (j < 0 || j >= cur.length) return cur; const next = [...cur]; [next[i], next[j]] = [next[j] as TemplateItem, next[i] as TemplateItem]; return next; });
  const body = { items: items.map((it) => ({ ...it, label: it.label.trim() })), settings: { autoRaiseOnNg: autoRaise } };
  const valid = name.trim() !== '' && items.length > 0 && items.every((it) => it.label.trim() !== '');

  const save = async (publish: boolean) => {
    const saved = await act.run(() => port.call('templates.save', { id: tpl?.id, version: tpl?.version, name, category, body }), { ok: publish ? undefined : t('下書きを保存しました', 'Draft saved') });
    if (!saved) return;
    if (publish) {
      const p = await act.run(() => port.call('templates.publish', { id: saved.id, version: saved.version }), { ok: t('公開しました。以後に開始する点検から新しい版が使われます', 'Published. Checks started from now on use the new version') });
      if (!p) return;
    }
    if (!tpl) route.go(`/templates/${saved.id}`, { replace: true });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        back={<A to="/tasks" className="mb-1 inline-flex min-h-9 items-center gap-1 text-sm text-muted"><ArrowLeft size={15} aria-hidden />{t('作業・点検へ戻る', 'Back to tasks')}</A>}
        title={tpl ? tpl.name : t('チェックリストを作成', 'New checklist')}
        sub={tpl ? <span className="flex flex-wrap items-center gap-2">{tpl.currentVersion === 0 ? <Badge tone="warn">{t('未公開', 'Unpublished')}</Badge> : <Badge tone="ok">{t(`公開中 v${tpl.currentVersion}`, `Published v${tpl.currentVersion}`)}</Badge>}{tpl.archived && <Badge>{t('アーカイブ済み', 'Archived')}</Badge>}<span>{t('更新', 'Updated')}: {fmtDateTime(tpl.updatedAt, locale, me.org.timezone)}</span></span> : undefined}
        actions={staff && tpl ? (
          <>
            <Btn icon={<Copy size={15} aria-hidden />} busy={act.saving} onClick={() => act.run(() => port.call('templates.duplicate', { id: tpl.id, name: `${tpl.name} ${t('（コピー）', '(copy)')}`.slice(0, 120) }), { ok: t('複製しました', 'Duplicated') }).then((r) => r && route.go(`/templates/${r.id}`))}>{t('複製', 'Duplicate')}</Btn>
            <Btn busy={act.saving} onClick={() => act.run(() => port.call('templates.archive', { id: tpl.id, version: tpl.version, archived: !tpl.archived }), { ok: tpl.archived ? t('元に戻しました', 'Restored') : t('アーカイブしました', 'Archived') })}>{tpl.archived ? t('アーカイブ解除', 'Unarchive') : t('アーカイブ', 'Archive')}</Btn>
          </>
        ) : undefined}
      />
      <Card title={t('基本', 'Basics')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr]">
          <Field label={t('名前', 'Name')}>{(id) => <input id={id} className="input" maxLength={120} disabled={ro} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('例：5S巡回（作業エリア）', 'e.g. 5S patrol (work area)')} />}</Field>
          <Field label={t('分類', 'Category')}>{(id) => <select id={id} className="input" disabled={ro} value={category} onChange={(e) => setCategory(e.target.value as (typeof CATS)[number])}>{CATS.map((c) => <option key={c} value={c}>{categoryLabel(c, locale)}</option>)}</select>}</Field>
        </div>
        <label className="mt-3 flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5" disabled={ro} checked={autoRaise} onChange={(e) => setAutoRaise(e.target.checked)} /><span>{t('点検の完了時に、NGの項目を自動で是正・改善に登録する（同じ点検の同じ項目は二重登録されません）', 'On completion, register every NG item as an improvement automatically (the same item of the same check is never registered twice)')}</span></label>
      </Card>

      <Card title={t(`項目（${items.length}）`, `Items (${items.length})`)} actions={!ro ? <Btn small icon={<Plus size={14} aria-hidden />} onClick={() => setItems((cur) => [...cur, blankItem()])} disabled={items.length >= 100}>{t('項目を追加', 'Add item')}</Btn> : undefined}>
        <ol className="space-y-3">
          {items.map((it, i) => (
            <li key={it.key} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-end gap-2">
                <span className="w-6 pb-3 text-sm tabular-nums text-muted">{i + 1}</span>
                <Field label={t('項目名（確認する内容）', 'Item (what to check)')} className="min-w-52 flex-1">{(id) => <input id={id} className="input" maxLength={200} disabled={ro} value={it.label} onChange={(e) => upd(i, { label: e.target.value })} placeholder={t('例：通路に物が置かれていない', 'e.g. Nothing is left in the aisle')} />}</Field>
                <Field label={t('入力の種類', 'Answer type')}>{(id) => <select id={id} className="input !w-auto" disabled={ro} value={it.type} onChange={(e) => upd(i, { type: e.target.value as TemplateItem['type'] })}><option value="check">{t('OK / NG / 対象外', 'OK / NG / N/A')}</option><option value="number">{t('数値（基準値で判定）', 'Number (limits)')}</option><option value="score">{t('採点（0〜満点）', 'Score (0–max)')}</option></select>}</Field>
                {!ro && (
                  <span className="flex gap-1 pb-0.5">
                    <Btn small ghost aria-label={t('上へ', 'Move up')} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} aria-hidden /></Btn>
                    <Btn small ghost aria-label={t('下へ', 'Move down')} disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} aria-hidden /></Btn>
                    <Btn small ghost aria-label={t('項目を削除', 'Delete item')} disabled={items.length <= 1} onClick={() => setItems((cur) => cur.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden /></Btn>
                  </span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 pl-8 text-sm">
                <label className="flex min-h-10 items-center gap-2"><input type="checkbox" className="h-5 w-5" disabled={ro} checked={it.required} onChange={(e) => upd(i, { required: e.target.checked })} />{t('必須', 'Required')}</label>
                <label className="flex min-h-10 items-center gap-2"><input type="checkbox" className="h-5 w-5" disabled={ro} checked={it.commentOnNg} onChange={(e) => upd(i, { commentOnNg: e.target.checked })} />{t('NG時はコメント必須', 'Comment required on NG')}</label>
                <label className="flex min-h-10 items-center gap-2"><input type="checkbox" className="h-5 w-5" disabled={ro} checked={it.photoOnNg} onChange={(e) => upd(i, { photoOnNg: e.target.checked })} />{t('NG時は写真必須', 'Photo required on NG')}</label>
                {it.type === 'number' && (
                  <>
                    <label className="flex items-center gap-1">{t('単位', 'Unit')}<input className="input !min-h-9 !w-20 !py-0" maxLength={16} disabled={ro} value={it.unit ?? ''} onChange={(e) => upd(i, { unit: e.target.value || undefined })} /></label>
                    <label className="flex items-center gap-1">{t('下限', 'Min')}<input className="input !min-h-9 !w-24 !py-0" type="number" step="any" disabled={ro} value={it.min ?? ''} onChange={(e) => upd(i, { min: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
                    <label className="flex items-center gap-1">{t('上限', 'Max')}<input className="input !min-h-9 !w-24 !py-0" type="number" step="any" disabled={ro} value={it.max ?? ''} onChange={(e) => upd(i, { max: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
                  </>
                )}
                {it.type === 'score' && <label className="flex items-center gap-1">{t('満点', 'Max score')}<input className="input !min-h-9 !w-20 !py-0" type="number" min={1} max={100} disabled={ro} value={it.maxScore ?? 5} onChange={(e) => upd(i, { maxScore: Math.min(100, Math.max(1, Number(e.target.value) || 5)) })} /><span className="text-xs text-muted">{t('（満点の40%以下はNG扱い）', '(40% or less counts as NG)')}</span></label>}
              </div>
            </li>
          ))}
        </ol>
        {!ro && (
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
            <p className="mr-auto max-w-xl text-xs text-muted">{t('「公開」で現在の内容を新しい版として確定します。すでに開始・提出済みの点検は、開始時の版のまま変わりません。', '“Publish” freezes the current content as a new version. Checks already started or submitted keep the version they started with.')}</p>
            <Btn busy={act.saving} disabled={!valid} onClick={() => save(false)}>{t('下書き保存', 'Save draft')}</Btn>
            <Btn primary icon={<Send size={15} aria-hidden />} busy={act.saving} disabled={!valid} onClick={() => save(true)}>{t('保存して公開', 'Save & publish')}</Btn>
          </div>
        )}
        {!staff && <p className="mt-3 text-xs text-muted">{t('チェックリストの編集はリーダー・管理者が行えます。', 'Leaders and admins can edit checklists.')}</p>}
      </Card>

      {loaded && loaded.versions.length > 0 && (
        <Card title={t('公開済みの版', 'Published versions')} bodyClass="p-0">
          <ul className="divide-y divide-line text-sm">
            {loaded.versions.map((v) => (
              <li key={v.id} className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2">
                <Badge tone={v.version === tpl?.currentVersion ? 'ok' : 'neutral'}>v{v.version}</Badge>
                <span className="min-w-0 flex-1 truncate">{v.name} ・ {t(`${v.items.length}項目`, `${v.items.length} items`)}</span>
                <span className="text-xs text-muted">{fmtDateTime(v.createdAt, locale, me.org.timezone)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

export function TemplateScreen({ id }: { id: string }) {
  const q = useOp('templates.get', { id: id === 'new' ? '00000000-0000-4000-8000-000000000000' : id }, { enabled: id !== 'new' });
  if (id === 'new') return <Editor loaded={null} />;
  return <QueryView q={q} rows={6}>{(d) => <Editor key={`${d.template.id}:${d.template.version}`} loaded={d} />}</QueryView>;
}
