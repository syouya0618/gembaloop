'use client';

import { ArrowLeft, ClipboardCheck, GripVertical, Link2, MessageSquare, Package, Plus, Repeat, Search, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { CATEGORIES, IMPROVEMENT_STATUSES, PRIORITIES, can, nextStatuses, type ImprovementStatus } from '@/core/domain/rules';
import type { OpOutput } from '@/core/ops';
import type { ImprovementRow } from '@/core/ops/improvements';
import { A, newRequestId, useAction, useApp, useOp, usePrefs, useRoute, useToasts } from '../app';
import { categoryLabel, fmtDateTime, fmtDay, priorityLabel, statusLabel } from '../labels';
import { callOrQueue } from '../outbox';
import { PeerLink } from './integration';
import { Badge, Btn, Card, cx, Dialog, Empty, Field, OverdueBadge, PageHeader, Pager, Photo, PhotoPicker, PriorityBadge, QueryView, Seg, StatusBadge } from '../ui';

// ------------------------------------------------------------------ shared pieces
function useLookups() {
  const zones = useOp('zones.list', {});
  const users = useOp('users.list', {});
  return { zones: zones.data ?? [], users: users.data ?? [] };
}

function MetaBadges({ imp }: { imp: Pick<ImprovementRow, 'overdue' | 'recurrenceOf' | 'reopenedCount'> }) {
  const { t } = usePrefs();
  return (
    <>
      {imp.overdue && <OverdueBadge />}
      {(imp.recurrenceOf || imp.reopenedCount > 0) && (
        <Badge tone="warn" icon={<Repeat size={12} aria-hidden />}>
          {imp.recurrenceOf ? t('再発', 'Recurrence') : t('再開', 'Reopened')}
        </Badge>
      )}
    </>
  );
}

interface Pending {
  imp: Pick<ImprovementRow, 'id' | 'version' | 'status' | 'actionTaken' | 'title' | 'seq'>;
  to: ImprovementStatus;
}

/** Collects what a transition needs (action taken / review note) and performs it. One dialog for board, list and detail. */
function TransitionDialog({ pending, onClose }: { pending: Pending | null; onClose: () => void }) {
  const { port } = useApp();
  const { t, locale } = usePrefs();
  const act = useAction();
  const [action, setAction] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    setAction(pending?.imp.actionTaken ?? '');
    setNote('');
  }, [pending]);
  if (!pending) return null;
  const { imp, to } = pending;
  const toReview = to === 'review';
  const fromReview = imp.status === 'review';
  const reopen = imp.status === 'done';
  const go = async () => {
    const r = await act.run(() => port.call('improvements.transition', { id: imp.id, version: imp.version, to, note, actionTaken: toReview ? action : undefined }), { ok: t(`「${statusLabel(to, locale)}」に変更しました`, `Moved to “${statusLabel(to, locale)}”`) });
    if (r) onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`#${imp.seq} ${statusLabel(imp.status, locale)} → ${statusLabel(to, locale)}`}
      footer={
        <>
          <Btn onClick={onClose}>{t('キャンセル', 'Cancel')}</Btn>
          <Btn primary busy={act.saving} disabled={toReview && action.trim() === ''} onClick={go}>
            {t('変更する', 'Confirm')}
          </Btn>
        </>
      }
    >
      <p className="mb-3 text-sm font-semibold">{imp.title}</p>
      {toReview && (
        <Field label={t('対応内容（必須）', 'Action taken (required)')} hint={t('何をどう直したかを書いてください。確認者がこれを見て判断します。', 'Describe what was done. The reviewer decides based on this.')}>
          {(id) => <textarea id={id} className="input" maxLength={4000} value={action} onChange={(e) => setAction(e.target.value)} />}
        </Field>
      )}
      {(fromReview || reopen) && (
        <Field label={fromReview ? (to === 'done' ? t('確認結果', 'Review result') : t('差し戻しの理由', 'Reason for sending back')) : t('再開の理由', 'Reason for reopening')}>
          {(id) => <textarea id={id} className="input" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>
      )}
      {!toReview && !fromReview && !reopen && <p className="text-sm text-muted">{t('状態を変更します。', 'The status will be changed.')}</p>}
    </Dialog>
  );
}

function Filters({ value, onChange, children }: { value: { zoneId: string; assigneeId: string; q: string }; onChange: (v: { zoneId: string; assigneeId: string; q: string }) => void; children?: ReactNode }) {
  const { t } = usePrefs();
  const { zones, users } = useLookups();
  const [text, setText] = useState(value.q);
  return (
    <form className="no-print flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); onChange({ ...value, q: text.trim() }); }}>
      <select className="input !w-auto" aria-label={t('区画で絞り込み', 'Filter by zone')} value={value.zoneId} onChange={(e) => onChange({ ...value, zoneId: e.target.value })}>
        <option value="">{t('すべての区画', 'All zones')}</option>
        {zones.map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}
      </select>
      <select className="input !w-auto" aria-label={t('担当で絞り込み', 'Filter by assignee')} value={value.assigneeId} onChange={(e) => onChange({ ...value, assigneeId: e.target.value })}>
        <option value="">{t('すべての担当', 'All assignees')}</option>
        {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
      <div className="flex gap-1">
        <input className="input !w-44" type="search" aria-label={t('キーワード', 'Keyword')} placeholder={t('キーワード', 'Keyword')} value={text} onChange={(e) => setText(e.target.value)} />
        <Btn type="submit" aria-label={t('検索', 'Search')}><Search size={16} aria-hidden /></Btn>
      </div>
      {children}
    </form>
  );
}

// ------------------------------------------------------------------ board + list
function BoardCard({ card, onMove }: { card: ImprovementRow; onMove: (to: ImprovementStatus) => void }) {
  const { t, locale } = usePrefs();
  const { me } = useApp();
  const mayWrite = can.record({ id: me.user.id, role: me.user.role, name: me.user.name });
  return (
    <li
      draggable={mayWrite}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/gl-improvement', card.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      className="card p-3 text-sm"
    >
      <div className="flex items-start gap-1">
        {mayWrite && <GripVertical size={14} className="mt-1 shrink-0 cursor-grab text-muted" aria-hidden />}
        <A to={`/improvements/${card.id}`} className="min-w-0 flex-1 font-semibold leading-snug hover:underline">
          <span className="mr-1 font-normal text-muted">#{card.seq}</span>
          {card.title}
        </A>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {card.zoneCode && <Badge>{card.zoneCode}</Badge>}
        <Badge>{categoryLabel(card.category, locale)}</Badge>
        <PriorityBadge priority={card.priority} />
        <MetaBadges imp={card} />
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>{card.assigneeName ?? t('担当未定', 'Unassigned')}</span>
        <span className={cx(card.overdue && 'font-bold text-danger')}>{card.dueDate ? t(`${fmtDay(card.dueDate, locale)} まで`, `Due ${fmtDay(card.dueDate, locale)}`) : t('期限なし', 'No due date')}</span>
      </div>
      {mayWrite && (
        // Keyboard / touch alternative to drag and drop.
        <label className="mt-2 flex items-center gap-2 text-xs text-muted">
          <span className="shrink-0">{t('移動', 'Move')}</span>
          <select className="input !min-h-9 !py-0 text-sm" value="" aria-label={t(`#${card.seq} の状態を変更`, `Change status of #${card.seq}`)} onChange={(e) => e.target.value && onMove(e.target.value as ImprovementStatus)}>
            <option value="">{statusLabel(card.status, locale)}</option>
            {nextStatuses(card.status).map((s) => <option key={s} value={s}>→ {statusLabel(s, locale)}</option>)}
          </select>
        </label>
      )}
    </li>
  );
}

export function ImprovementsScreen() {
  const { t, locale } = usePrefs();
  const route = useRoute();
  const { push } = useToasts();
  const view = route.query.get('view') === 'list' ? 'list' : 'board';
  const [filter, setFilter] = useState({ zoneId: route.query.get('zoneId') ?? '', assigneeId: '', q: '' });
  const [overdueOnly, setOverdueOnly] = useState(route.query.get('overdue') === '1');
  const [recurrenceOnly, setRecurrenceOnly] = useState(false);
  const [statuses, setStatuses] = useState<ImprovementStatus[]>([]);
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<Pending | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const f = { zoneId: filter.zoneId || undefined, assigneeId: filter.assigneeId || undefined, q: filter.q || undefined };
  const board = useOp('improvements.board', f, { enabled: view === 'board' });
  const list = useOp('improvements.list', { ...f, overdueOnly, recurrenceOnly, statuses: statuses.length ? statuses : undefined, page, pageSize: 25 }, { enabled: view === 'list' });
  useEffect(() => setPage(1), [filter, overdueOnly, recurrenceOnly, statuses]);

  const drop = (to: ImprovementStatus, id: string) => {
    const card = board.data?.columns.flatMap((c) => c.cards).find((c) => c.id === id);
    if (!card || card.status === to) return;
    if (!nextStatuses(card.status).includes(to)) {
      push('danger', t(`「${statusLabel(card.status, locale)}」から「${statusLabel(to, locale)}」へは直接移動できません`, `Cannot move directly from “${statusLabel(card.status, locale)}” to “${statusLabel(to, locale)}”`));
      return;
    }
    setPending({ imp: card, to });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('是正・改善', 'Improvements')}
        sub={t('指摘（気づき）→ 対応 → 確認 → 完了。再開・再発も履歴に残ります。', 'Finding → action → review → done. Reopening and recurrences stay in the history.')}
        actions={
          <>
            <Seg label={t('表示', 'View')} value={view} onChange={(v) => route.go(v === 'list' ? '/improvements?view=list' : '/improvements', { replace: true })} options={[{ value: 'board', label: t('カンバン', 'Board') }, { value: 'list', label: t('一覧', 'List') }]} />
            <A to="/improvements/new" className="btn btn-primary"><Plus size={16} aria-hidden />{t('指摘・改善を登録', 'New')}</A>
          </>
        }
      />
      <Filters value={filter} onChange={setFilter}>
        {view === 'list' && (
          <>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />{t('期限超過のみ', 'Overdue only')}</label>
            <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={recurrenceOnly} onChange={(e) => setRecurrenceOnly(e.target.checked)} />{t('再発・再開のみ', 'Recurring only')}</label>
          </>
        )}
      </Filters>

      {view === 'board' ? (
        <QueryView q={board} rows={6}>
          {(b) => (
            <div className="scroll-x -mx-3 px-3 lg:mx-0 lg:px-0">
              <div className="grid min-w-[880px] grid-cols-4 gap-3">
                {b.columns.map((col) => (
                  <section
                    key={col.status}
                    aria-label={`${statusLabel(col.status, locale)} (${col.total})`}
                    onDragOver={(e) => { if (e.dataTransfer.types.includes('text/gl-improvement')) { e.preventDefault(); setOver(col.status); } }}
                    onDragLeave={() => setOver((o) => (o === col.status ? null : o))}
                    onDrop={(e) => { e.preventDefault(); setOver(null); drop(col.status, e.dataTransfer.getData('text/gl-improvement')); }}
                    className={cx('rounded-[10px] border bg-panel2 p-2', over === col.status ? 'border-accent' : 'border-line')}
                  >
                    <header className="mb-2 flex items-center justify-between px-1">
                      <StatusBadge status={col.status} />
                      <span className="text-sm font-bold tabular-nums">{col.total}</span>
                    </header>
                    {col.cards.length === 0 ? (
                      <p className="px-2 py-6 text-center text-xs text-muted">{t('該当なし', 'None')}</p>
                    ) : (
                      <ul className="space-y-2">
                        {col.cards.map((c) => <BoardCard key={c.id} card={c} onMove={(to) => setPending({ imp: c, to })} />)}
                      </ul>
                    )}
                    {col.total > col.cards.length && (
                      <A to="/improvements?view=list" className="mt-2 block px-2 py-2 text-center text-xs font-semibold text-accent">
                        {t(`ほか ${col.total - col.cards.length}件は一覧で表示`, `${col.total - col.cards.length} more in the list view`)}
                      </A>
                    )}
                  </section>
                ))}
              </div>
            </div>
          )}
        </QueryView>
      ) : (
        <Card bodyClass="p-0">
          <div className="no-print flex flex-wrap gap-2 border-b border-line p-3">
            {IMPROVEMENT_STATUSES.map((s) => (
              <button key={s} type="button" aria-pressed={statuses.includes(s)} onClick={() => setStatuses((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]))} className={cx('btn btn-sm', statuses.includes(s) && 'btn-primary')}>
                {statusLabel(s, locale)}
              </button>
            ))}
          </div>
          <QueryView q={list}>
            {(l) =>
              l.total === 0 ? (
                <Empty title={t('該当する是正・改善はありません', 'No improvements match')} />
              ) : (
                <>
                  <div className="scroll-x" tabIndex={0}>
                    <table className="table min-w-[760px]">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>{t('タイトル', 'Title')}</th>
                          <th>{t('状態', 'Status')}</th>
                          <th>{t('区画', 'Zone')}</th>
                          <th>{t('担当', 'Assignee')}</th>
                          <th>{t('期限', 'Due')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {l.data.map((r) => (
                          <tr key={r.id}>
                            <td className="tabular-nums text-muted">{r.seq}</td>
                            <td>
                              <A to={`/improvements/${r.id}`} className="font-semibold hover:underline">{r.title}</A>
                              <span className="ml-2 inline-flex gap-1 align-middle"><MetaBadges imp={r} /></span>
                            </td>
                            <td><StatusBadge status={r.status} /></td>
                            <td>{r.zoneCode ?? '—'}</td>
                            <td>{r.assigneeName ?? '—'}</td>
                            <td className={cx(r.overdue && 'font-bold text-danger')}>{fmtDay(r.dueDate, locale)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-3"><Pager page={l.page} pageSize={l.pageSize} total={l.total} onPage={setPage} /></div>
                </>
              )
            }
          </QueryView>
        </Card>
      )}
      <TransitionDialog pending={pending} onClose={() => setPending(null)} />
    </div>
  );
}

// ------------------------------------------------------------------ create
export function ImprovementNewScreen() {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const route = useRoute();
  const { push } = useToasts();
  const act = useAction();
  const { zones, users } = useLookups();
  const staff = can.manageWork({ id: me.user.id, role: me.user.role, name: me.user.name });
  const [form, setForm] = useState({ title: '', description: '', category: '5s', priority: 'medium', zoneId: route.query.get('zoneId') ?? '', assigneeId: '', dueDate: '' });
  const [requestId] = useState(newRequestId);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const save = () =>
    act.run(async () => {
      const r = await callOrQueue(port, me.user.id, 'improvements.create', { title: form.title, description: form.description, category: form.category as (typeof CATEGORIES)[number], priority: form.priority as (typeof PRIORITIES)[number], zoneId: form.zoneId || null, assigneeId: form.assigneeId || null, dueDate: form.dueDate || null, recurrenceOf: route.query.get('recurrenceOf'), clientRequestId: requestId }, `${t('是正・改善の登録', 'New improvement')}: ${form.title}`);
      if (r.queued) {
        push('info', t('端末に保存しました（未送信）。接続が戻ると送信します', 'Kept on this device (not sent yet). It will be sent when the connection returns'));
        route.go('/improvements');
      } else {
        push('ok', t('登録しました。写真は次の画面で追加できます', 'Registered. You can add photos on the next screen'));
        route.go(`/improvements/${(r.data as { id: string }).id}`);
      }
    });
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader back={<A to="/improvements" className="mb-1 inline-flex min-h-9 items-center gap-1 text-sm text-muted"><ArrowLeft size={15} aria-hidden />{t('是正・改善へ戻る', 'Back')}</A>} title={t('指摘・改善を登録', 'Register a finding / improvement')} />
      <Card>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Field label={t('タイトル（必須）', 'Title (required)')}>{(id) => <input id={id} className="input" required maxLength={160} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder={t('例：A-01 通路に台車が置かれている', 'e.g. A-01 cart left in the aisle')} />}</Field>
          <Field label={t('内容', 'Details')}>{(id) => <textarea id={id} className="input" maxLength={4000} value={form.description} onChange={(e) => set('description', e.target.value)} />}</Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('区画・設備', 'Zone / equipment')}>{(id) => <select id={id} className="input" value={form.zoneId} onChange={(e) => set('zoneId', e.target.value)}><option value="">{t('（指定しない）', '(none)')}</option>{zones.map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}</select>}</Field>
            <Field label={t('分類', 'Category')}>{(id) => <select id={id} className="input" value={form.category} onChange={(e) => set('category', e.target.value)}>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c, locale)}</option>)}</select>}</Field>
            <Field label={t('優先度', 'Priority')}>{(id) => <select id={id} className="input" value={form.priority} onChange={(e) => set('priority', e.target.value)}>{PRIORITIES.map((p) => <option key={p} value={p}>{priorityLabel(p, locale)}</option>)}</select>}</Field>
            <Field label={t('期限', 'Due date')}>{(id) => <input id={id} className="input" type="date" value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} />}</Field>
            <Field label={t('担当', 'Assignee')} hint={staff ? undefined : t('作業者は自分を担当にするか、未定のまま登録できます。', 'Workers can assign themselves or leave it unassigned.')}>
              {(id) => (
                <select id={id} className="input" value={form.assigneeId} onChange={(e) => set('assigneeId', e.target.value)}>
                  <option value="">{t('未定', 'Unassigned')}</option>
                  {users.filter((u) => u.role !== 'viewer' && (staff || u.id === me.user.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              )}
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <A to="/improvements" className="btn">{t('キャンセル', 'Cancel')}</A>
            <Btn type="submit" primary busy={act.saving} disabled={form.title.trim() === ''}>{t('登録する', 'Register')}</Btn>
          </div>
        </form>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ detail
type Detail = OpOutput<'improvements.get'>;

const EVENT_TEXT: Record<string, [string, string]> = {
  create: ['登録', 'Registered'],
  update: ['内容を更新', 'Updated'],
  status: ['状態を変更', 'Status changed'],
  comment: ['コメント', 'Comment'],
  attach: ['写真', 'Photo'],
  ref: ['棚卸し参照', 'Inventory reference'],
};
const FIELD_TEXT: Record<string, [string, string]> = { title: ['タイトル', 'title'], priority: ['優先度', 'priority'], category: ['分類', 'category'], zoneId: ['区画', 'zone'], assigneeId: ['担当', 'assignee'], dueDate: ['期限', 'due date'], shareTitle: ['タイトル共有', 'title sharing'], description: ['内容', 'details'], actionTaken: ['対応内容', 'action taken'] };

function PhotoColumn({ title, kind, ids, ownerId, mayEdit }: { title: string; kind: 'before' | 'after' | 'evidence'; ids: { id: string }[]; ownerId: string; mayEdit: boolean }) {
  const { port } = useApp();
  const { t } = usePrefs();
  const act = useAction();
  return (
    <div>
      <p className="label">{title}</p>
      <div className="flex flex-wrap gap-2">
        {ids.map((p) => (
          <div key={p.id} className="relative">
            <Photo id={p.id} alt={title} className="h-28 w-40 rounded-lg border border-line" />
            {mayEdit && (
              <button type="button" className="absolute -right-2 -top-2 rounded-full border border-line bg-panel p-1.5" aria-label={t('写真を削除', 'Delete photo')} onClick={() => act.run(() => port.call('attachments.delete', { id: p.id }), { ok: t('写真を削除しました', 'Photo deleted') })}>
                <Trash2 size={13} aria-hidden />
              </button>
            )}
          </div>
        ))}
        {ids.length === 0 && <div className="flex h-28 w-40 items-center justify-center rounded-lg border border-dashed border-line-strong text-xs text-muted">{t('写真なし', 'No photo')}</div>}
      </div>
      {mayEdit && <div className="mt-2"><PhotoPicker busy={act.saving} onPick={(file) => act.run(() => port.upload({ ownerType: 'improvement', ownerId, kind, file }), { ok: t('写真を追加しました', 'Photo added') })} /></div>}
    </div>
  );
}

function InventoryRefs({ improvementId, mayEdit }: { improvementId: string; mayEdit: boolean }) {
  const { port } = useApp();
  const { t } = usePrefs();
  const status = useOp('integration.status');
  const connected = status.data?.status === 'connected';
  const refs = useOp('refs.list', { improvementId });
  const catalog = useOp('inventory.catalog', {}, { enabled: connected && mayEdit });
  const act = useAction();
  const [pick, setPick] = useState('');
  // With the integration off and no references, the panel (and its requests) does not appear at all.
  if (!status.data || (!status.data.configured && (refs.data?.length ?? 0) === 0)) return null;
  const add = () => {
    const [kind, id] = pick.split(':') as ['loc' | 'item', string];
    return act.run(() => port.call('refs.add', { improvementId, locationId: kind === 'loc' ? id : null, itemId: kind === 'item' ? id : null }), { ok: t('参照を追加しました', 'Reference added') }).then(() => setPick(''));
  };
  return (
    <Card title={<span className="flex items-center gap-2"><Package size={16} aria-hidden />{t('Inventory Hub の参照', 'Inventory Hub references')}{status.data.mock && <Badge tone="info">{t('模擬連携', 'Mock')}</Badge>}</span>} actions={<PeerLink status={status.data} />}>
      <p className="mb-2 text-xs text-muted">{t('人が確認して付けた参照です。相手側のデータは変更しません。「タイトル共有」がONの改善だけが相手側に表示されます。', 'References are added explicitly by a person and never change the other system. Only improvements with “share title” on are visible to it.')}</p>
      {(refs.data ?? []).length === 0 ? <p className="text-sm text-muted">{t('参照はありません。', 'No references.')}</p> : (
        <ul className="space-y-1 text-sm">
          {refs.data?.map((r) => (
            <li key={r.id} className="flex min-h-10 flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-1">
              <Link2 size={14} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{r.labelHidden ? t('参照名は非表示', 'Reference name hidden') : (r.label || r.locationId || r.itemId)}</span>
              {r.orphan && <Badge tone="warn">{t('孤立（接続先が異なります）', 'Orphaned (different instance)')}</Badge>}
              {mayEdit && <Btn small ghost aria-label={t('参照を外す', 'Remove reference')} onClick={() => act.run(() => port.call('refs.remove', { id: r.id }), { ok: t('参照を外しました', 'Reference removed') })}><Trash2 size={14} aria-hidden /></Btn>}
            </li>
          ))}
        </ul>
      )}
      {mayEdit && connected && catalog.data?.data && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <select className="input !w-auto min-w-52 flex-1" aria-label={t('参照する保管場所・品目', 'Location or item to reference')} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{t('保管場所・品目を選択…', 'Choose a location or item…')}</option>
            <optgroup label={t('保管場所', 'Locations')}>{catalog.data.data.locations.map((l) => <option key={l.id} value={`loc:${l.id}`}>{l.name}{l.active ? '' : t('（無効）', ' (inactive)')}</option>)}</optgroup>
            <optgroup label={t('品目', 'Items')}>{catalog.data.data.items.map((i) => <option key={i.id} value={`item:${i.id}`}>{i.sku} {i.name}</option>)}</optgroup>
          </select>
          <Btn small busy={act.saving} disabled={!pick} onClick={add}>{t('参照を追加', 'Add reference')}</Btn>
          {catalog.data.stale && <Badge tone="warn">{t('古い情報（取得失敗）', 'Stale data (fetch failed)')}</Badge>}
        </div>
      )}
      {mayEdit && !connected && status.data.configured && <p className="mt-2 text-xs text-warn">{t('現在 Inventory Hub に接続できていないため、新しい参照は追加できません。日常の記録には影響しません。', 'Inventory Hub is not reachable right now, so new references cannot be added. Daily work is not affected.')}</p>}
    </Card>
  );
}

function DetailView({ d }: { d: Detail }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const imp = d.improvement;
  const { zones, users } = useLookups();
  const act = useAction();
  const staff = can.manageWork({ id: me.user.id, role: me.user.role, name: me.user.name });
  const photos = useOp('attachments.list', { ownerType: 'improvement', ownerId: imp.id });
  const [pending, setPending] = useState<Pending | null>(null);
  const [comment, setComment] = useState('');
  const [form, setForm] = useState({ title: imp.title, description: imp.description, category: imp.category, priority: imp.priority, zoneId: imp.zoneId ?? '', assigneeId: imp.assigneeId ?? '', dueDate: imp.dueDate ?? '', shareTitle: imp.shareTitle, actionTaken: imp.actionTaken });
  const dirty = form.title !== imp.title || form.description !== imp.description || form.category !== imp.category || form.priority !== imp.priority || form.zoneId !== (imp.zoneId ?? '') || form.assigneeId !== (imp.assigneeId ?? '') || form.dueDate !== (imp.dueDate ?? '') || form.shareTitle !== imp.shareTitle || form.actionTaken !== imp.actionTaken;
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = () => act.run(() => port.call('improvements.update', { id: imp.id, version: imp.version, title: form.title, description: form.description, category: form.category, priority: form.priority, zoneId: form.zoneId || null, assigneeId: form.assigneeId || null, dueDate: form.dueDate || null, shareTitle: form.shareTitle, actionTaken: form.actionTaken }), { ok: t('保存しました', 'Saved') });
  const ro = !d.mayEdit;
  const by = (kind: string) => (photos.data ?? []).filter((p) => p.kind === kind);
  const userName = (id: unknown) => users.find((u) => u.id === id)?.name ?? (id ? '…' : t('未定', 'unassigned'));

  return (
    <div className="space-y-4">
      <PageHeader
        back={<A to="/improvements" className="mb-1 inline-flex min-h-9 items-center gap-1 text-sm text-muted"><ArrowLeft size={15} aria-hidden />{t('是正・改善へ戻る', 'Back')}</A>}
        title={<><span className="mr-2 text-muted">#{imp.seq}</span>{imp.title}</>}
        sub={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={imp.status} /><PriorityBadge priority={imp.priority} /><MetaBadges imp={imp} /><span>{t('登録', 'Reported')}: {imp.reporterName ?? '—'} ・ {fmtDateTime(imp.createdAt, locale, me.org.timezone)}</span></span>}
        actions={d.allowedNext.map((to) => (
          <Btn key={to} primary={to === 'done' || to === 'review' || (imp.status === 'open' && to === 'in_progress')} onClick={() => setPending({ imp, to })}>
            → {statusLabel(to, locale)}
          </Btn>
        ))}
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card title={t('内容', 'Details')}>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <Field label={t('タイトル', 'Title')}>{(id) => <input id={id} className="input" required maxLength={160} disabled={ro} value={form.title} onChange={(e) => set('title', e.target.value)} />}</Field>
              <Field label={t('内容', 'Details')}>{(id) => <textarea id={id} className="input" maxLength={4000} disabled={ro} value={form.description} onChange={(e) => set('description', e.target.value)} />}</Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label={t('区画・設備', 'Zone / equipment')}>{(id) => <select id={id} className="input" disabled={ro} value={form.zoneId} onChange={(e) => set('zoneId', e.target.value)}><option value="">{t('（指定しない）', '(none)')}</option>{zones.map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}</select>}</Field>
                <Field label={t('分類', 'Category')}>{(id) => <select id={id} className="input" disabled={ro} value={form.category} onChange={(e) => set('category', e.target.value as typeof form.category)}>{CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c, locale)}</option>)}</select>}</Field>
                <Field label={t('優先度', 'Priority')}>{(id) => <select id={id} className="input" disabled={ro} value={form.priority} onChange={(e) => set('priority', e.target.value as typeof form.priority)}>{PRIORITIES.map((p) => <option key={p} value={p}>{priorityLabel(p, locale)}</option>)}</select>}</Field>
                <Field label={t('担当（責任者）', 'Assignee (owner)')}>{(id) => <select id={id} className="input" disabled={ro} value={form.assigneeId} onChange={(e) => set('assigneeId', e.target.value)}><option value="">{t('未定', 'Unassigned')}</option>{users.filter((u) => u.role !== 'viewer' && (staff || u.id === me.user.id || u.id === imp.assigneeId)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}</Field>
                <Field label={t('期限', 'Due date')}>{(id) => <input id={id} className="input" type="date" disabled={ro} value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} />}</Field>
              </div>
              <Field label={t('対応内容', 'Action taken')} hint={t('確認待ちに進めるには入力が必要です。', 'Required before asking for review.')}>{(id) => <textarea id={id} className="input" maxLength={4000} disabled={ro} value={form.actionTaken} onChange={(e) => set('actionTaken', e.target.value)} />}</Field>
              {imp.reviewNote && <p className="rounded-lg border border-line bg-panel2 p-3 text-sm"><span className="font-semibold">{t('確認結果', 'Review result')}: </span>{imp.reviewNote}</p>}
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5" disabled={ro} checked={form.shareTitle} onChange={(e) => set('shareTitle', e.target.checked)} />
                {t('連携先（Inventory Hub）に短いタイトル・状態・期限を共有する', 'Share the short title, status and due date with the connected Inventory Hub')}
              </label>
              {!ro && <div className="flex justify-end"><Btn type="submit" primary busy={act.saving} disabled={!dirty || form.title.trim() === ''}>{t('変更を保存', 'Save changes')}</Btn></div>}
              {ro && <p className="text-xs text-muted">{t('この項目は閲覧のみです（担当者・登録者・リーダー以上が変更できます）。', 'Read only (the assignee, the reporter or a leader can edit).')}</p>}
            </form>
          </Card>

          <Card title={t('写真（Before / After）', 'Photos (before / after)')}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <PhotoColumn title={t('改善前（Before）', 'Before')} kind="before" ids={by('before')} ownerId={imp.id} mayEdit={d.mayEdit} />
              <PhotoColumn title={t('改善後（After）', 'After')} kind="after" ids={by('after')} ownerId={imp.id} mayEdit={d.mayEdit} />
            </div>
            {(by('evidence').length > 0 || d.mayEdit) && <div className="mt-4 border-t border-line pt-3"><PhotoColumn title={t('その他の証跡', 'Other evidence')} kind="evidence" ids={by('evidence')} ownerId={imp.id} mayEdit={d.mayEdit} /></div>}
          </Card>
          <InventoryRefs improvementId={imp.id} mayEdit={d.mayEdit} />
        </div>

        <div className="space-y-4">
          {(d.source || d.previous) && (
            <Card title={t('根拠・関連', 'Evidence & links')}>
              <div className="space-y-2 text-sm">
                {d.source && (
                  <A to={`/inspections/${d.source.inspectionId}`} className="flex min-h-11 items-start gap-2 rounded-lg border border-line p-3 hover:bg-panel2">
                    <ClipboardCheck size={16} className="mt-0.5 shrink-0" aria-hidden />
                    <span className="min-w-0">
                      <span className="block font-semibold">{t('元の点検', 'Source inspection')}: {d.source.templateName}</span>
                      <span className="block text-muted">{d.source.itemLabel} — {d.source.comment || t('コメントなし', 'no comment')}</span>
                      <span className="block text-xs text-muted">{fmtDateTime(d.source.submittedAt, locale, me.org.timezone)}</span>
                    </span>
                  </A>
                )}
                {d.previous && (
                  <A to={`/improvements/${d.previous.id}`} className="flex min-h-11 items-start gap-2 rounded-lg border border-line p-3 hover:bg-panel2">
                    <Repeat size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />
                    <span className="min-w-0"><span className="block font-semibold">{t('再発元', 'Recurrence of')}: #{d.previous.seq} {d.previous.title}</span></span>
                  </A>
                )}
              </div>
            </Card>
          )}
          <Card title={t('履歴', 'History')}>
            <ol className="space-y-3 text-sm">
              {d.events.map((e) => {
                const det = e.detail as { from?: string; to?: string; note?: string; text?: string; changes?: Record<string, { from: unknown; to: unknown }>; reopen?: boolean; removed?: unknown; kind?: string };
                return (
                  <li key={e.id} className="border-l-2 border-line pl-3">
                    <p className="text-xs text-muted">{fmtDateTime(e.at, locale, me.org.timezone)} ・ {e.actorName ?? t('システム', 'System')}</p>
                    <p className="font-semibold">
                      {(EVENT_TEXT[e.kind] ?? [e.kind, e.kind])[locale === 'ja' ? 0 : 1]}
                      {e.kind === 'status' && det.from && det.to && <>: {statusLabel(det.from, locale)} → {statusLabel(det.to, locale)}{det.reopen && <Badge tone="warn" className="ml-2">{t('再開', 'Reopened')}</Badge>}</>}
                      {e.kind === 'attach' && <>: {det.kind} {det.removed ? t('（削除）', '(removed)') : ''}</>}
                    </p>
                    {e.kind === 'update' && det.changes && (
                      <ul className="text-muted">
                        {Object.entries(det.changes).map(([k, v]) => (
                          <li key={k}>
                            {(FIELD_TEXT[k] ?? [k, k])[locale === 'ja' ? 0 : 1]}
                            {k === 'assigneeId' ? `: ${userName(v.from)} → ${userName(v.to)}` : k === 'dueDate' ? `: ${fmtDay(v.from as string | null, locale)} → ${fmtDay(v.to as string | null, locale)}` : k === 'priority' ? `: ${priorityLabel(String(v.from), locale)} → ${priorityLabel(String(v.to), locale)}` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                    {(det.note || det.text) && <p className="whitespace-pre-wrap break-words">{det.note || det.text}</p>}
                  </li>
                );
              })}
            </ol>
            {can.record({ id: me.user.id, role: me.user.role, name: me.user.name }) && (
              <form className="mt-4 flex items-end gap-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); void act.run(() => port.call('improvements.comment', { id: imp.id, text: comment }), { ok: t('コメントしました', 'Comment added') }).then((r) => r && setComment('')); }}>
                <Field label={t('コメントを追加', 'Add a comment')} className="flex-1">{(id) => <input id={id} className="input" maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />}</Field>
                <Btn type="submit" busy={act.saving} disabled={comment.trim() === ''} aria-label={t('コメントを送信', 'Send comment')}><MessageSquare size={16} aria-hidden /></Btn>
              </form>
            )}
          </Card>
        </div>
      </div>
      <TransitionDialog pending={pending} onClose={() => setPending(null)} />
    </div>
  );
}

export function ImprovementDetailScreen({ id }: { id: string }) {
  const q = useOp('improvements.get', { id });
  // Keyed by version: after a save or a conflict reload the form follows the server copy.
  return <QueryView q={q} rows={8}>{(d) => <DetailView key={`${d.improvement.id}:${d.improvement.version}`} d={d} />}</QueryView>;
}
