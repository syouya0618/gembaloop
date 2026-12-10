'use client';

import { CheckCircle2, ChevronRight, CircleDashed, ClipboardList, Play, Plus, QrCode, ScanLine, SkipForward } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { addDays } from '@/core/domain/dates';
import { can } from '@/core/domain/rules';
import { A, newRequestId, useAction, useApp, useOp, usePrefs, useRoute, useToasts } from '../app';
import { categoryLabel, fmtDateTime, fmtDay, taskKindLabel } from '../labels';
import { callOrQueue } from '../outbox';
import { Badge, Btn, Card, Dialog, Empty, Field, PageHeader, QueryView, Seg } from '../ui';

export interface TaskLike {
  id: string;
  title: string;
  kind: string;
  templateId: string | null;
  zoneCode: string | null;
  day: string;
  startTime: string | null;
  status: 'planned' | 'done' | 'skipped';
  inspectionId: string | null;
  assignees: { id: string; name: string }[];
  missed: boolean;
}

/**
 * One task = one row = one action. Simple routine work is recorded with a single tap on "完了";
 * work with a checklist opens (or resumes) its inspection instead.
 */
export function TaskRow({ task, today, showAssignees }: { task: TaskLike; today: string; showAssignees?: boolean }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const route = useRoute();
  const { push } = useToasts();
  const act = useAction();
  const mayRecord = can.record({ id: me.user.id, role: me.user.role, name: me.user.name });
  const future = task.day > today;

  const complete = () =>
    act.run(async () => {
      const r = await callOrQueue(port, me.user.id, 'occurrences.complete', { id: task.id, clientRequestId: newRequestId() }, `${t('作業完了', 'Task done')}: ${task.title}`);
      push(r.queued ? 'info' : 'ok', r.queued ? t('端末に保存しました（未送信）。接続が戻ると送信します', 'Kept on this device (not sent yet). It will be sent when the connection returns') : t('完了を記録しました', 'Recorded as done'));
    });
  const start = () =>
    act.run(async () => {
      const r = await port.call('inspections.start', { occurrenceId: task.id, clientRequestId: newRequestId() });
      route.go(`/inspections/${r.id}`);
    });

  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
      {task.status === 'done' ? <CheckCircle2 size={20} className="shrink-0 text-ok" aria-hidden /> : task.status === 'skipped' ? <SkipForward size={20} className="shrink-0 text-muted" aria-hidden /> : <CircleDashed size={20} className="shrink-0 text-muted" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">
          {task.zoneCode && <span className="mr-1.5 text-muted">{task.zoneCode}</span>}
          {task.title}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
          <span>{taskKindLabel(task.kind, locale)}</span>
          {task.day !== today && <span>{fmtDay(task.day, locale, { weekday: true })}</span>}
          {task.startTime && <span>{task.startTime}〜</span>}
          {showAssignees && <span>{task.assignees.map((a) => a.name).join(' / ') || t('未割当', 'Unassigned')}</span>}
        </p>
      </div>
      {task.missed && <Badge tone="danger">{t('未記録', 'Not recorded')}</Badge>}
      {task.status === 'done' && (
        <>
          <Badge tone="ok">{t('完了', 'Done')}</Badge>
          {task.inspectionId && (
            <A to={`/inspections/${task.inspectionId}`} className="btn btn-sm" aria-label={t('点検記録を見る', 'Open the record')}>
              <ChevronRight size={16} aria-hidden />
            </A>
          )}
        </>
      )}
      {task.status === 'skipped' && <Badge>{t('スキップ', 'Skipped')}</Badge>}
      {task.status === 'planned' && !future && mayRecord && (
        task.templateId ? (
          <Btn primary busy={act.saving} icon={<Play size={16} aria-hidden />} onClick={start}>
            {task.inspectionId ? t('点検を再開', 'Resume check') : t('点検を開始', 'Start check')}
          </Btn>
        ) : (
          <Btn primary busy={act.saving} icon={<CheckCircle2 size={16} aria-hidden />} onClick={complete}>
            {t('完了', 'Done')}
          </Btn>
        )
      )}
      {task.status === 'planned' && future && <Badge>{t('予定', 'Planned')}</Badge>}
    </li>
  );
}

type Detector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> };

/** Camera scanning uses the browser's built-in BarcodeDetector when present. Otherwise the code under the QR is typed in. */
function QrDialog({ open, onClose, onCode }: { open: boolean; onClose: () => void; onCode: (code: string) => void }) {
  const { t } = usePrefs();
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'idle' | 'scanning' | 'unsupported' | 'denied'>('idle');
  const [code, setCode] = useState('');
  useEffect(() => {
    if (!open) return;
    const Ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) {
      setState('unsupported');
      return;
    }
    let stream: MediaStream | null = null;
    let timer = 0;
    let live = true;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => {
        stream = s;
        if (!live || !video.current) return s.getTracks().forEach((x) => x.stop());
        video.current.srcObject = s;
        void video.current.play();
        setState('scanning');
        const detector = new Ctor({ formats: ['qr_code'] });
        timer = window.setInterval(async () => {
          if (!video.current || video.current.readyState < 2) return;
          const found = await detector.detect(video.current).catch(() => []);
          const m = found.map((f) => /\/q\/([A-Za-z0-9]{6,16})\b/.exec(f.rawValue)?.[1]).find(Boolean);
          if (m) onCode(m);
        }, 400);
      })
      .catch(() => setState('denied'));
    return () => {
      live = false;
      window.clearInterval(timer);
      stream?.getTracks().forEach((x) => x.stop());
    };
  }, [open, onCode]);
  return (
    <Dialog open={open} onClose={onClose} title={t('QR・コードで区画を開く', 'Open a zone by QR / code')}>
      <div className="space-y-3">
        {state === 'scanning' || state === 'idle' ? (
          <video ref={video} muted playsInline className="aspect-video w-full rounded-lg bg-black" aria-label={t('カメラ映像', 'Camera preview')} />
        ) : (
          <p className="rounded-lg border border-line bg-panel2 p-3 text-sm">
            {state === 'denied'
              ? t('カメラを使用できません（許可されていないか、他のアプリが使用中です）。下にコードを入力してください。', 'The camera is not available (permission denied or in use). Type the code below.')
              : t('このブラウザはアプリ内QR読み取りに対応していません。端末のカメラアプリでQRを読むと同じ画面が開きます。または下にコードを入力してください。', 'This browser has no in-app QR reader. Scanning the label with the device camera app opens the same page, or type the code below.')}
          </p>
        )}
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) onCode(code.trim()); }}>
          <Field label={t('QRの下に印字されたコード', 'Code printed under the QR')} className="flex-1">
            {(id) => <input id={id} className="input uppercase" inputMode="text" autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD234567" />}
          </Field>
          <Btn type="submit" primary disabled={code.trim().length < 6}>{t('開く', 'Open')}</Btn>
        </form>
      </div>
    </Dialog>
  );
}

export function TasksScreen() {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const route = useRoute();
  const { push } = useToasts();
  const actor = { id: me.user.id, role: me.user.role, name: me.user.name };
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [qr, setQr] = useState(false);
  const [zoneId, setZoneId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const act = useAction();
  const occ = useOp('occurrences.list', { from: addDays(me.today, -7), to: me.today, mine: scope === 'mine' });
  const zones = useOp('zones.list', {});
  const templates = useOp('templates.list', {});
  const drafts = useOp('inspections.list', { status: 'draft', mine: true, pageSize: 10 });

  const openCode = async (code: string) => {
    try {
      const z = await port.call('zones.byQr', { code });
      setQr(false);
      route.go(`/zones/${z.id}`);
    } catch {
      push('danger', t('このコードの区画が見つかりません', 'No zone matches this code'));
    }
  };
  const startAdHoc = () =>
    act.run(async () => {
      const r = await port.call('inspections.start', { templateId, zoneId: zoneId || null, clientRequestId: newRequestId() });
      route.go(`/inspections/${r.id}`);
    });

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('作業・点検', 'Tasks & checks')}
        sub={fmtDay(me.today, locale, { weekday: true, year: true })}
        actions={
          <>
            <Btn icon={<QrCode size={16} aria-hidden />} onClick={() => setQr(true)}>
              {t('QR・コード', 'QR / code')}
            </Btn>
            <Seg label={t('表示範囲', 'Scope')} value={scope} onChange={setScope} options={[{ value: 'mine', label: t('自分の担当', 'Mine') }, { value: 'all', label: t('全体', 'Everyone') }]} />
          </>
        }
      />
      <QueryView q={occ}>
        {(rows) => {
          const todayRows = rows.filter((r) => r.day === me.today && r.status !== 'skipped');
          const missed = rows.filter((r) => r.missed);
          return (
            <>
              <Card title={t('今日', 'Today')} bodyClass="p-0">
                {todayRows.length === 0 ? <Empty title={scope === 'mine' ? t('今日の担当はありません', 'Nothing is assigned to you today') : t('今日の予定はありません', 'Nothing scheduled today')} /> : <ul className="divide-y divide-line">{todayRows.map((r) => <TaskRow key={r.id} task={r} today={me.today} showAssignees={scope === 'all'} />)}</ul>}
              </Card>
              {missed.length > 0 && (
                <Card title={<span className="flex items-center gap-2">{t('未記録（過去7日）', 'Not recorded (last 7 days)')}<Badge tone="danger">{missed.length}</Badge></span>} bodyClass="p-0">
                  <ul className="divide-y divide-line">{missed.map((r) => <TaskRow key={r.id} task={r} today={me.today} showAssignees={scope === 'all'} />)}</ul>
                  <p className="border-t border-line px-4 py-2 text-xs text-muted">{t('実施済みなら後からでも記録できます（遅れて記録したことは履歴に残ります）。', 'If the work was done you can still record it (the late entry is kept in the history).')}</p>
                </Card>
              )}
            </>
          );
        }}
      </QueryView>

      {can.record(actor) && (
        <Card title={<span className="flex items-center gap-2"><ScanLine size={16} aria-hidden />{t('予定外の点検を始める', 'Start an unscheduled check')}</span>}>
          <form className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); void startAdHoc(); }}>
            <Field label={t('区画・設備', 'Zone / equipment')}>
              {(id) => (
                <select id={id} className="input" value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                  <option value="">{t('（指定しない）', '(none)')}</option>
                  {(zones.data ?? []).map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}
                </select>
              )}
            </Field>
            <Field label={t('チェックリスト', 'Checklist')}>
              {(id) => (
                <select id={id} className="input" required value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  <option value="">{t('選択してください', 'Choose…')}</option>
                  {(templates.data ?? []).filter((x) => x.currentVersion > 0).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              )}
            </Field>
            <Btn type="submit" primary busy={act.saving} disabled={!templateId} icon={<Play size={16} aria-hidden />}>{t('開始', 'Start')}</Btn>
          </form>
        </Card>
      )}

      {(drafts.data?.data.length ?? 0) > 0 && (
        <Card title={t('入力途中の点検（下書き）', 'Checks in progress (drafts)')} bodyClass="p-0">
          <ul className="divide-y divide-line text-sm">
            {drafts.data?.data.map((d) => (
              <li key={d.id}>
                <A to={`/inspections/${d.id}`} className="flex min-h-12 items-center gap-2 px-4 py-2 hover:bg-panel2">
                  <span className="min-w-0 flex-1 truncate">{d.zoneCode && <span className="mr-1 font-semibold">{d.zoneCode}</span>}{d.templateName}</span>
                  <span className="text-xs text-muted">{fmtDateTime(d.updatedAt, locale, me.org.timezone)}</span>
                  <Badge tone="warn">{t('下書き', 'Draft')}</Badge>
                </A>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title={<span className="flex items-center gap-2"><ClipboardList size={16} aria-hidden />{t('チェックリスト（テンプレート）', 'Checklist templates')}</span>} bodyClass="p-0" actions={can.manageWork(actor) ? <A to="/templates/new" className="btn btn-sm"><Plus size={15} aria-hidden />{t('新規作成', 'New')}</A> : undefined}>
        <QueryView q={templates}>
          {(list) =>
            list.length === 0 ? (
              <Empty title={t('テンプレートがまだありません', 'No templates yet')} hint={t('リーダー・管理者が作成して公開すると、点検に使えるようになります。', 'A leader or admin creates and publishes one to make it available.')} />
            ) : (
              <ul className="divide-y divide-line text-sm">
                {list.map((x) => (
                  <li key={x.id}>
                    <A to={`/templates/${x.id}`} className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2 hover:bg-panel2">
                      <span className="min-w-0 flex-1 truncate font-semibold">{x.name}</span>
                      <Badge>{categoryLabel(x.category, locale)}</Badge>
                      <span className="text-xs text-muted">{t(`${x.itemCount}項目`, `${x.itemCount} items`)}</span>
                      {x.currentVersion === 0 ? <Badge tone="warn">{t('未公開', 'Unpublished')}</Badge> : <Badge tone="ok">v{x.currentVersion}</Badge>}
                      {x.currentVersion > 0 && x.hasUnpublishedChanges && <Badge tone="warn">{t('未公開の変更あり', 'Unpublished changes')}</Badge>}
                    </A>
                  </li>
                ))}
              </ul>
            )
          }
        </QueryView>
      </Card>
      <QrDialog open={qr} onClose={() => setQr(false)} onCode={openCode} />
    </div>
  );
}
