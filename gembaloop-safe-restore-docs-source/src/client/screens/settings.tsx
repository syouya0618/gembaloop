'use client';

import { Copy, Download, KeyRound, Monitor, Plus, ShieldAlert, Upload, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RestoreReport } from '@/core/backup';
import { can, ROLES, type Role } from '@/core/domain/rules';
import { isAppError } from '@/core/errors';
import type { TeamRow, UserRow } from '@/core/ops/org';
import type { ZoneRow } from '@/core/ops/places';
import { A, useAction, useApp, useOp, usePrefs, useRoute, useToasts } from '../app';
import { errorText, fmtDateTime, roleLabel, WEEKDAYS } from '../labels';
import { Badge, Btn, Card, cx, Dialog, Empty, Field, PageHeader, Pager, QueryView, Seg } from '../ui';
import { IntegrationSettings } from './integration';
import { downloadText } from './reports';

type Section = 'org' | 'users' | 'zones' | 'notifications' | 'integration' | 'signage' | 'backup' | 'audit' | 'help';

function CopyBox({ value, label }: { value: string; label: string }) {
  const { t } = usePrefs();
  const { push } = useToasts();
  return (
    <div className="flex items-center gap-2">
      <input className="input font-mono text-sm" readOnly value={value} aria-label={label} onFocus={(e) => e.target.select()} />
      <Btn small icon={<Copy size={14} aria-hidden />} onClick={() => navigator.clipboard?.writeText(value).then(() => push('ok', t('コピーしました', 'Copied')), () => push('info', t('コピーできませんでした。選択してコピーしてください', 'Could not copy. Select the text and copy it')))}>{t('コピー', 'Copy')}</Btn>
    </div>
  );
}

// ------------------------------------------------------------------ organisation
function OrgSection() {
  const { port } = useApp();
  const { t, locale } = usePrefs();
  const q = useOp('org.get');
  const act = useAction();
  const [f, setF] = useState<{ name: string; timezone: string; defaultLocale: 'ja' | 'en'; signupEnabled: boolean; reviewerSeparation: boolean; closedWeekdays: number[]; kioskShowNames: boolean } | null>(null);
  useEffect(() => {
    if (q.data) setF({ name: q.data.name, timezone: q.data.timezone, defaultLocale: q.data.defaultLocale, signupEnabled: q.data.signupEnabled, reviewerSeparation: q.data.reviewerSeparation, closedWeekdays: q.data.closedWeekdays, kioskShowNames: q.data.kioskShowNames });
  }, [q.data]);
  return (
    <QueryView q={q}>
      {(org) => !f ? null : (
        <div className="space-y-4">
          <Card title={t('組織', 'Organisation')}>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act.run(() => port.call('org.update', { version: org.version, ...f }), { ok: t('保存しました', 'Saved') }); }}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label={t('組織・拠点名', 'Organisation / site name')}>{(id) => <input id={id} className="input" maxLength={120} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
                <Field label={t('タイムゾーン（IANA名）', 'Time zone (IANA name)')} hint={t('「今日」の境界と期限判定に使います。例: Asia/Tokyo', 'Defines “today” and due dates. Example: Asia/Tokyo')}>{(id) => <input id={id} className="input" required value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} />}</Field>
                <Field label={t('既定の言語', 'Default language')}>{(id) => <select id={id} className="input" value={f.defaultLocale} onChange={(e) => setF({ ...f, defaultLocale: e.target.value as 'ja' | 'en' })}><option value="ja">日本語</option><option value="en">English</option></select>}</Field>
              </div>
              <fieldset>
                <legend className="label">{t('定休の曜日', 'Regular closed weekdays')}</legend>
                <div className="flex flex-wrap gap-1">{WEEKDAYS[locale].map((w, i) => <button key={w} type="button" aria-pressed={f.closedWeekdays.includes(i)} className={cx('btn btn-sm !min-w-11', f.closedWeekdays.includes(i) && 'btn-primary')} onClick={() => setF({ ...f, closedWeekdays: f.closedWeekdays.includes(i) ? f.closedWeekdays.filter((x) => x !== i) : [...f.closedWeekdays, i].sort() })}>{w}</button>)}</div>
              </fieldset>
              <label className="flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5" checked={f.reviewerSeparation} onChange={(e) => setF({ ...f, reviewerSeparation: e.target.checked })} /><span>{t('確認者を分離する（対応した本人は完了確認できない。確認はリーダー以上）', 'Separate reviewer (the person who did the work cannot confirm it; a leader or admin confirms)')}</span></label>
              <label className="flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5" checked={f.signupEnabled} onChange={(e) => setF({ ...f, signupEnabled: e.target.checked })} /><span>{t('ログイン画面からの利用登録を受け付ける（登録後も管理者の承認まで利用不可。既定はOFF）', 'Allow self-registration from the login screen (accounts stay pending until an admin approves; off by default)')}</span></label>
              <label className="flex min-h-11 items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5" checked={f.kioskShowNames} onChange={(e) => setF({ ...f, kioskShowNames: e.target.checked })} /><span>{t('掲示モードで担当者名を表示する（既定は非表示）', 'Show assignee names in signage mode (hidden by default)')}</span></label>
              <div className="flex justify-end"><Btn type="submit" primary busy={act.saving}>{t('保存', 'Save')}</Btn></div>
            </form>
          </Card>
          <Card title={t('インストール識別子', 'Installation identity')}>
            <p className="mb-2 text-sm text-muted">{t('連携先がこのインストールを識別するためのランダムなIDです。バックアップからの復元では維持されます。別環境へ複製したときは再発行してください（既存の連携は再接続・再マッピングが必要になります）。', 'A random id that lets connected systems identify this installation. It is kept when restoring a backup. After cloning to another environment, regenerate it (existing integrations must reconnect and re-map).')}</p>
            <CopyBox value={org.instanceId} label="instance id" />
            <Btn small danger className="mt-2" busy={act.saving} onClick={() => { if (window.prompt(t('再発行するには REGENERATE と入力', 'Type REGENERATE to confirm')) === 'REGENERATE') void act.run(() => port.call('org.regenerateInstanceId', { confirm: 'REGENERATE' }), { ok: t('再発行しました', 'Regenerated') }); }}>{t('IDを再発行', 'Regenerate id')}</Btn>
          </Card>
        </div>
      )}
    </QueryView>
  );
}

// ------------------------------------------------------------------ users & teams
function UsersSection() {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const users = useOp('users.list', { includeInactive: true });
  const teams = useOp('teams.list');
  const act = useAction();
  const [invite, setInvite] = useState(false);
  const [inv, setInv] = useState({ login: '', name: '', role: 'worker' as Role, teamIds: [] as string[] });
  const [link, setLink] = useState<{ title: string; url: string } | null>(null);
  const [team, setTeam] = useState<{ row: TeamRow | null } | null>(null);
  const [tf, setTf] = useState({ name: '', memberIds: [] as string[] });
  useEffect(() => setTf({ name: team?.row?.name ?? '', memberIds: team?.row?.memberIds ?? [] }), [team]);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const update = (u: UserRow, patch: Partial<Pick<UserRow, 'role' | 'status'>>) => act.run(() => port.call('users.update', { id: u.id, version: u.version, name: u.name, role: patch.role ?? u.role, status: patch.status ?? u.status }), { ok: t('更新しました', 'Updated') });
  const doInvite = async () => {
    const r = await act.run(() => port.call('users.invite', inv));
    if (r) {
      setInvite(false);
      setInv({ login: '', name: '', role: 'worker', teamIds: [] });
      setLink({ title: t('招待リンク（7日間有効・1回限り）', 'Invite link (valid 7 days, single use)'), url: `${origin}${r.path}` });
    }
  };
  return (
    <div className="space-y-4">
      <Card title={t('ユーザー', 'Users')} bodyClass="p-0" actions={<Btn small primary icon={<UserPlus size={14} aria-hidden />} onClick={() => setInvite(true)}>{t('招待', 'Invite')}</Btn>}>
        <QueryView q={users}>
          {(list) => (
            <div className="scroll-x" tabIndex={0}>
              <table className="table min-w-[760px]">
                <thead><tr><th>{t('名前', 'Name')}</th><th>{t('ログインID', 'Login')}</th><th>{t('権限', 'Role')}</th><th>{t('状態', 'Status')}</th><th>{t('操作', 'Actions')}</th></tr></thead>
                <tbody>
                  {list.map((u) => (
                    <tr key={u.id}>
                      <td className="font-semibold">{u.name}{u.id === me.user.id && <Badge className="ml-2">{t('自分', 'you')}</Badge>}</td>
                      <td className="text-muted">{u.login}</td>
                      <td><select className="input !min-h-9 !w-auto !py-0 text-sm" aria-label={t(`${u.name} の権限`, `Role of ${u.name}`)} value={u.role} disabled={act.saving} onChange={(e) => update(u, { role: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{roleLabel(r, locale)}</option>)}</select></td>
                      <td>{u.status === 'active' ? <Badge tone="ok">{t('有効', 'Active')}</Badge> : u.status === 'pending' ? <Badge tone="warn">{t('承認待ち', 'Pending')}</Badge> : <Badge>{t('無効', 'Disabled')}</Badge>}</td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          {u.status === 'pending' && <Btn small primary onClick={() => update(u, { status: 'active' })}>{t('承認', 'Approve')}</Btn>}
                          {u.status === 'active' && u.id !== me.user.id && <Btn small onClick={() => update(u, { status: 'disabled' })}>{t('無効化', 'Disable')}</Btn>}
                          {u.status === 'disabled' && <Btn small onClick={() => update(u, { status: 'active' })}>{t('有効化', 'Enable')}</Btn>}
                          {u.status !== 'disabled' && <Btn small icon={<KeyRound size={13} aria-hidden />} onClick={() => act.run(() => port.call('users.resetLink', { id: u.id })).then((r) => r && setLink({ title: u.status === 'pending' ? t('招待リンク（再発行）', 'Invite link (reissued)') : t('パスワード再設定リンク（24時間有効・1回限り）', 'Password reset link (valid 24 h, single use)'), url: `${origin}${r.path}` }))}>{u.status === 'pending' ? t('招待リンク', 'Invite link') : t('再設定リンク', 'Reset link')}</Btn>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryView>
        <p className="border-t border-line px-4 py-2 text-xs text-muted">{t('メール送信機能は不要です。招待・再設定リンクを本人に直接伝えてください。無効化は次の操作から即時に反映されます。最後の管理者は無効化・降格できません。', 'No e-mail service is needed: hand the invite / reset link to the person directly. Disabling takes effect on their next request. The last admin cannot be disabled or demoted.')}</p>
      </Card>

      <Card title={t('チーム', 'Teams')} bodyClass="p-0" actions={<Btn small icon={<Plus size={14} aria-hidden />} onClick={() => setTeam({ row: null })}>{t('追加', 'Add')}</Btn>}>
        <QueryView q={teams}>
          {(list) => list.length === 0 ? <Empty title={t('チームはまだありません', 'No teams yet')} hint={t('チームを区画に結び付けると、その区画の記録は所属メンバーと管理者だけが閲覧・記録できます。', 'Linking a team to a zone restricts that zone’s records to its members and admins.')} /> : (
            <ul className="divide-y divide-line text-sm">
              {list.map((x) => (
                <li key={x.id} className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2">
                  <span className="font-semibold">{x.name}</span>
                  <span className="min-w-0 flex-1 truncate text-muted">{x.memberIds.map((id) => users.data?.find((u) => u.id === id)?.name ?? '…').join(' / ') || t('メンバーなし', 'no members')}</span>
                  <Btn small onClick={() => setTeam({ row: x })}>{t('編集', 'Edit')}</Btn>
                </li>
              ))}
            </ul>
          )}
        </QueryView>
      </Card>

      <Dialog open={invite} onClose={() => setInvite(false)} title={t('ユーザーを招待', 'Invite a user')} footer={<><Btn onClick={() => setInvite(false)}>{t('キャンセル', 'Cancel')}</Btn><Btn primary busy={act.saving} disabled={inv.login.trim().length < 3 || inv.name.trim() === ''} onClick={doInvite}>{t('招待リンクを作成', 'Create invite link')}</Btn></>}>
        <div className="space-y-3">
          <Field label={t('ログインID（メールアドレスなど）', 'Login (e.g. e-mail address)')}>{(id) => <input id={id} className="input" autoComplete="off" maxLength={200} value={inv.login} onChange={(e) => setInv({ ...inv, login: e.target.value })} />}</Field>
          <Field label={t('名前', 'Name')}>{(id) => <input id={id} className="input" maxLength={80} value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} />}</Field>
          <Field label={t('権限', 'Role')}>{(id) => <select id={id} className="input" value={inv.role} onChange={(e) => setInv({ ...inv, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{roleLabel(r, locale)}</option>)}</select>}</Field>
          {(teams.data ?? []).length > 0 && (
            <fieldset><legend className="label">{t('チーム', 'Teams')}</legend><div className="flex flex-wrap gap-x-4">{teams.data?.map((x) => <label key={x.id} className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={inv.teamIds.includes(x.id)} onChange={(e) => setInv({ ...inv, teamIds: e.target.checked ? [...inv.teamIds, x.id] : inv.teamIds.filter((y) => y !== x.id) })} />{x.name}</label>)}</div></fieldset>
          )}
        </div>
      </Dialog>
      <Dialog open={link !== null} onClose={() => setLink(null)} title={link?.title ?? ''} footer={<Btn primary onClick={() => setLink(null)}>{t('閉じる', 'Close')}</Btn>}>
        <p className="mb-2 text-sm text-muted">{t('このリンクは今だけ表示されます（サーバーにはハッシュのみ保存）。本人に安全な方法で伝えてください。', 'This link is shown only now (the server keeps just a hash). Pass it to the person through a safe channel.')}</p>
        {link && <CopyBox value={link.url} label={link.title} />}
        {port.kind === 'demo' && <p className="mt-2 text-xs text-warn">{t('デモにはログイン機能がないため、このリンクは開けません。本番では初回パスワード設定画面が開きます。', 'The demo has no accounts, so this link cannot be opened here. In production it opens the set-password screen.')}</p>}
      </Dialog>
      <Dialog open={team !== null} onClose={() => setTeam(null)} title={team?.row ? t('チームを編集', 'Edit team') : t('チームを追加', 'Add team')} footer={<>{team?.row && <Btn danger className="mr-auto" onClick={() => { const row = team.row; if (row && window.confirm(t('このチームを削除しますか？', 'Delete this team?'))) void act.run(() => port.call('teams.delete', { id: row.id })).then((r) => r && setTeam(null)); }}>{t('削除', 'Delete')}</Btn>}<Btn onClick={() => setTeam(null)}>{t('キャンセル', 'Cancel')}</Btn><Btn primary busy={act.saving} disabled={tf.name.trim() === ''} onClick={() => act.run(() => port.call('teams.save', { id: team?.row?.id, version: team?.row?.version, name: tf.name, memberIds: tf.memberIds }), { ok: t('保存しました', 'Saved') }).then((r) => r && setTeam(null))}>{t('保存', 'Save')}</Btn></>}>
        <div className="space-y-3">
          <Field label={t('チーム名', 'Team name')}>{(id) => <input id={id} className="input" maxLength={80} value={tf.name} onChange={(e) => setTf({ ...tf, name: e.target.value })} />}</Field>
          <fieldset><legend className="label">{t('メンバー', 'Members')}</legend><div className="flex flex-wrap gap-x-4">{(users.data ?? []).filter((u) => u.status === 'active').map((u) => <label key={u.id} className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={tf.memberIds.includes(u.id)} onChange={(e) => setTf({ ...tf, memberIds: e.target.checked ? [...tf.memberIds, u.id] : tf.memberIds.filter((y) => y !== u.id) })} />{u.name}</label>)}</div></fieldset>
        </div>
      </Dialog>
    </div>
  );
}

// ------------------------------------------------------------------ zones & equipment
function ZonesSection() {
  const { port, me } = useApp();
  const { t } = usePrefs();
  const admin = can.administer({ id: me.user.id, role: me.user.role, name: me.user.name });
  const zones = useOp('zones.list', { includeInactive: true });
  const teams = useOp('teams.list');
  const act = useAction();
  const [edit, setEdit] = useState<{ row: ZoneRow | null } | null>(null);
  const [f, setF] = useState({ code: '', name: '', kind: 'area' as 'area' | 'equipment', parentId: '', active: true, teamIds: [] as string[] });
  useEffect(() => { const r = edit?.row; setF({ code: r?.code ?? '', name: r?.name ?? '', kind: r?.kind ?? 'area', parentId: r?.parentId ?? '', active: r?.active ?? true, teamIds: r?.teamIds ?? [] }); }, [edit]);
  const save = () => act.run(() => port.call('zones.save', { id: edit?.row?.id, version: edit?.row?.version, code: f.code, name: f.name, kind: f.kind, parentId: f.parentId || null, mapId: edit?.row?.mapId ?? null, active: f.active, teamIds: admin ? f.teamIds : undefined }), { ok: t('保存しました', 'Saved') }).then((r) => r && setEdit(null));
  return (
    <Card title={t('区画・設備', 'Zones & equipment')} bodyClass="p-0" actions={<Btn small primary icon={<Plus size={14} aria-hidden />} onClick={() => setEdit({ row: null })}>{t('追加', 'Add')}</Btn>}>
      <QueryView q={zones}>
        {(list) => list.length === 0 ? <Empty title={t('区画がまだありません', 'No zones yet')} hint={t('区画（エリア）や設備を登録し、「フロアマップ」で配置します。', 'Register zones / equipment here and place them on the floor map.')} /> : (
          <ul className="divide-y divide-line text-sm">
            {list.map((z) => (
              <li key={z.id} className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2">
                <span className="w-16 font-bold">{z.code}</span>
                <span className="min-w-0 flex-1 truncate">{z.name}</span>
                <Badge>{z.kind === 'area' ? t('区画', 'Area') : t('設備', 'Equipment')}</Badge>
                {z.teamIds.length > 0 && <Badge tone="info">{t(`チーム限定 ${z.teamIds.length}`, `${z.teamIds.length} team(s) only`)}</Badge>}
                {!z.active && <Badge>{t('無効', 'Inactive')}</Badge>}
                <A to={`/zones/${z.id}`} className="btn btn-sm">{t('開く', 'Open')}</A>
                <Btn small onClick={() => setEdit({ row: z })}>{t('編集', 'Edit')}</Btn>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <Dialog open={edit !== null} onClose={() => setEdit(null)} title={edit?.row ? t('区画・設備を編集', 'Edit zone / equipment') : t('区画・設備を追加', 'Add zone / equipment')} footer={<><Btn onClick={() => setEdit(null)}>{t('キャンセル', 'Cancel')}</Btn><Btn primary busy={act.saving} disabled={f.code.trim() === '' || f.name.trim() === ''} onClick={save}>{t('保存', 'Save')}</Btn></>}>
        <div className="space-y-3">
          <div className="grid grid-cols-[8rem_1fr] gap-3">
            <Field label={t('コード', 'Code')}>{(id) => <input id={id} className="input" maxLength={24} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="A-01" />}</Field>
            <Field label={t('名称', 'Name')}>{(id) => <input id={id} className="input" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('種類', 'Kind')}>{(id) => <select id={id} className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'area' | 'equipment' })}><option value="area">{t('区画（エリア）', 'Area')}</option><option value="equipment">{t('設備', 'Equipment')}</option></select>}</Field>
            <Field label={t('親の区画（任意）', 'Parent zone (optional)')}>{(id) => <select id={id} className="input" value={f.parentId} onChange={(e) => setF({ ...f, parentId: e.target.value })}><option value="">{t('なし', 'None')}</option>{(zones.data ?? []).filter((z) => z.kind === 'area' && z.id !== edit?.row?.id).map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}</select>}</Field>
          </div>
          {admin && (teams.data ?? []).length > 0 && (
            <fieldset><legend className="label">{t('閲覧・記録できるチーム（未選択＝全員）', 'Teams with access (none = everyone)')}</legend><div className="flex flex-wrap gap-x-4">{teams.data?.map((x) => <label key={x.id} className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={f.teamIds.includes(x.id)} onChange={(e) => setF({ ...f, teamIds: e.target.checked ? [...f.teamIds, x.id] : f.teamIds.filter((y) => y !== x.id) })} />{x.name}</label>)}</div></fieldset>
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />{t('有効（無効にしても過去の記録は残ります）', 'Active (records are kept when deactivated)')}</label>
        </div>
      </Dialog>
    </Card>
  );
}

// ------------------------------------------------------------------ signage
function SignageSection() {
  const { port } = useApp();
  const { t, locale } = usePrefs();
  const devices = useOp('kiosk.devices');
  const act = useAction();
  const [name, setName] = useState('');
  const [code, setCode] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <Card title={<span className="flex items-center gap-2"><Monitor size={16} aria-hidden />{t('掲示モード（大型画面）', 'Signage mode (wall display)')}</span>} actions={<A to="/signage" className="btn btn-sm">{t('表示をプレビュー', 'Preview')}</A>}>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>{t('下で表示端末の名前を入れて「ペアリングコードを発行」を押します（10分間有効）。', 'Enter a name for the display below and issue a pairing code (valid 10 minutes).')}</li>
          <li>{t('表示端末のブラウザで /kiosk を開き、コードを入力します。', 'On the display, open /kiosk in a browser and type the code.')}</li>
          <li>{t('端末はユーザーとしてログインしません。閲覧専用で、氏名と写真は既定で表示されません。いつでも失効できます。', 'The display never signs in as a user. It is read-only, shows no names or photos by default, and can be revoked at any time.')}</li>
        </ol>
        {port.kind === 'demo' ? <p className="mt-3 rounded-lg border border-line bg-info-soft p-2 text-sm">{t('デモではペアリングは行えません（サーバーが必要）。「表示をプレビュー」で掲示画面を確認できます。', 'Pairing needs a server and is not available in the demo. Use “Preview” to see the signage screen.')}</p> : (
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act.run(() => port.call('kiosk.pair', { name })).then((r) => r && (setCode(r.code), setName(''))); }}>
            <Field label={t('表示端末の名前', 'Display name')} className="min-w-48 flex-1">{(id) => <input id={id} className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('例：事務所前モニター', 'e.g. Office hallway monitor')} />}</Field>
            <Btn type="submit" primary busy={act.saving} disabled={name.trim() === ''}>{t('ペアリングコードを発行', 'Issue pairing code')}</Btn>
          </form>
        )}
        {code && <p className="mt-3 rounded-lg border border-accent p-3 text-center"><span className="block text-xs text-muted">{t('ペアリングコード（10分間有効）', 'Pairing code (valid 10 minutes)')}</span><span className="font-mono text-3xl font-bold tracking-[0.3em]">{code}</span></p>}
      </Card>
      <Card title={t('ペアリング済みの端末', 'Paired displays')} bodyClass="p-0">
        <QueryView q={devices}>
          {(list) => list.length === 0 ? <Empty title={t('端末はありません', 'No displays')} /> : (
            <ul className="divide-y divide-line text-sm">
              {list.map((d) => (
                <li key={d.id} className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2">
                  <span className="font-semibold">{d.name}</span>
                  <span className="min-w-0 flex-1 text-xs text-muted">{t('最終表示', 'Last seen')}: {fmtDateTime(d.lastSeenAt, locale)}</span>
                  {d.revokedAt ? <Badge>{t('失効済み', 'Revoked')}</Badge> : <><Badge tone="ok">{t('有効', 'Active')}</Badge><Btn small danger busy={act.saving} onClick={() => act.run(() => port.call('kiosk.revoke', { id: d.id }), { ok: t('失効しました', 'Revoked') })}>{t('失効', 'Revoke')}</Btn></>}
                </li>
              ))}
            </ul>
          )}
        </QueryView>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ backup / restore
function BackupSection() {
  const { port } = useApp();
  const { t, locale } = usePrefs();
  const { push } = useToasts();
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<unknown>(null);
  const [fileName, setFileName] = useState('');
  const [report, setReport] = useState<RestoreReport | null>(null);
  const [confirm, setConfirm] = useState('');
  const guard = async <R,>(fn: () => Promise<R>): Promise<R | undefined> => {
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      push('danger', isAppError(e) ? errorText(e, locale) : t('処理に失敗しました', 'The operation failed'));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  const doExport = () => guard(async () => {
    const file = await port.backupExport();
    downloadText(`gemba-loop-backup-${file.exportedAt.slice(0, 10)}.json`, 'application/json', JSON.stringify(file));
    push('ok', t('バックアップを保存しました', 'Backup downloaded'));
  });
  const pick = async (f: File | undefined) => {
    setReport(null);
    setConfirm('');
    if (!f) return;
    try {
      setData(JSON.parse(await f.text()));
      setFileName(f.name);
    } catch {
      setData(null);
      push('danger', t('JSONとして読み込めません', 'The file is not valid JSON'));
    }
  };
  const dry = () => guard(async () => setReport(await port.backupRestore(data, { dryRun: true })));
  const real = () => guard(async () => {
    await port.backupRestore(data, { dryRun: false });
    push('ok', t('復元しました。再読み込みします', 'Restored. Reloading'));
    window.setTimeout(() => window.location.assign(port.kind === 'demo' ? '/demo' : '/login'), 800);
  });
  return (
    <div className="space-y-4">
      <Card title={t('バックアップ', 'Backup')}>
        <p className="mb-3 text-sm text-muted">{t('すべての設定・記録・写真を1つのJSONファイルに書き出します。パスワードのハッシュと連携トークン（暗号化済み）を含むため、ファイルは厳重に保管してください。データ量が大きい場合は pg_dump とアップロード用ボリュームのコピーを使います（docs/operations/backup-restore.ja.md）。', 'Exports all settings, records and photos into one JSON file. It contains password hashes and the (encrypted) integration token, so store it securely. For large sites use pg_dump plus a copy of the upload volume (docs/operations/backup-restore.md).')}</p>
        <Btn primary busy={busy} icon={<Download size={16} aria-hidden />} onClick={doExport}>{t('バックアップをダウンロード', 'Download backup')}</Btn>
      </Card>
      <Card title={<span className="flex items-center gap-2"><ShieldAlert size={16} className="text-danger" aria-hidden />{t('復元', 'Restore')}</span>}>
        <p className="mb-3 text-sm text-muted">{t('復元は現在のデータをすべて置き換えます。まず「検証（dry-run）」で、実際の復元と同じ処理をトランザクション内で実行して取り消し、結果だけを確認します。', 'A restore replaces ALL current data. First run the dry-run: it performs the real restore inside a transaction and rolls it back, so you see exactly what would happen.')}</p>
        <label className="btn"><Upload size={16} aria-hidden />{t('バックアップファイルを選択', 'Choose backup file')}<input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} /></label>
        {fileName && <span className="ml-2 text-sm">{fileName}</span>}
        {data !== null && <div className="mt-3"><Btn busy={busy} onClick={dry}>{t('検証（dry-run）', 'Validate (dry-run)')}</Btn></div>}
        {report && (
          <div className="mt-3 rounded-lg border border-line p-3 text-sm">
            <p className="font-semibold text-ok">{t('検証に成功しました（データは変更されていません）', 'Dry-run succeeded (nothing was changed)')}</p>
            <p className="text-muted">{t('作成日時', 'Created')}: {fmtDateTime(report.exportedAt, locale)} ・ instance {report.instanceId.slice(0, 8)}… ・ {t(`写真 ${report.files}件`, `${report.files} photo file(s)`)}</p>
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">{Object.entries(report.counts).filter(([, n]) => n > 0).map(([k, n]) => <li key={k}>{k}: {n}</li>)}</ul>
            {report.missingFiles.length > 0 && <p className="mt-1 text-warn">{t(`写真ファイルが ${report.missingFiles.length} 件不足しています（記録は復元されます）`, `${report.missingFiles.length} photo file(s) are missing (records are still restored)`)}</p>}
            <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
              <Field label={t('実行するには RESTORE と入力', 'Type RESTORE to proceed')}>{(id) => <input id={id} className="input !w-40 font-mono" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />}</Field>
              <Btn danger busy={busy} disabled={confirm !== 'RESTORE'} onClick={real}>{t('すべて置き換えて復元', 'Replace everything and restore')}</Btn>
            </div>
            <p className="mt-2 text-xs text-muted">{t('復元後は全員がログアウトされ、バックアップ時点のアカウントでログインします。', 'After a restore everyone is signed out and logs in with the accounts from the backup.')}</p>
          </div>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ audit
function AuditSection() {
  const { t, locale } = usePrefs();
  const [page, setPage] = useState(1);
  const q = useOp('audit.list', { page, pageSize: 50 });
  return (
    <Card title={t('監査ログ（変更・出力・認証の記録）', 'Audit log (changes, exports, authentication)')} bodyClass="p-0">
      <QueryView q={q}>
        {(l) => (
          <>
            <div className="scroll-x" tabIndex={0}>
              <table className="table min-w-[720px]">
                <thead><tr><th>{t('日時', 'When')}</th><th>{t('実行者', 'Actor')}</th><th>{t('操作', 'Action')}</th><th>{t('対象', 'Target')}</th></tr></thead>
                <tbody>{l.data.map((a) => <tr key={a.id}><td className="tabular-nums">{fmtDateTime(a.at, locale)}</td><td>{a.actorName ?? '—'} <span className="text-xs text-muted">{a.actorRole}</span></td><td className="font-mono text-xs">{a.action}</td><td className="font-mono text-xs text-muted">{a.targetType}{a.targetId ? ` ${a.targetId.slice(0, 8)}…` : ''}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="px-3"><Pager page={l.page} pageSize={l.pageSize} total={l.total} onPage={setPage} /></div>
          </>
        )}
      </QueryView>
      <p className="border-t border-line px-4 py-2 text-xs text-muted">{t('監査ログは追記専用です（アプリのDBロールには更新・削除の権限がありません）。', 'The audit log is append-only (the application database role has no update / delete right on it).')}</p>
    </Card>
  );
}

// ------------------------------------------------------------------ static sections
function NotificationsSection() {
  const { t } = usePrefs();
  return (
    <Card title={t('通知', 'Notifications')}>
      <dl className="space-y-3 text-sm">
        <div><dt className="font-semibold">{t('アプリ内通知', 'In-app notifications')} <Badge tone="ok">{t('有効', 'On')}</Badge></dt><dd className="text-muted">{t('担当の割当、今日の担当、期限超過、確認待ち、点検NG、利用登録の承認待ちを、ベルのアイコンに表示します。', 'Assignments, today’s tasks, overdue items, review requests, NG findings and pending sign-ups appear under the bell icon.')}</dd></div>
        <div><dt className="font-semibold">{t('プッシュ通知', 'Push notifications')} <Badge>{t('このバージョンでは未提供', 'Not provided in this version')}</Badge></dt><dd className="text-muted">{t('V1では端末へのプッシュ配信は行いません（配信済みのように見える表示もしません）。アプリを開いたときにベルで確認してください。', 'V1 does not deliver push messages to devices (and never pretends it did). Check the bell when you open the app.')}</dd></div>
        <div><dt className="font-semibold">{t('通知の生成タイミング', 'When notifications are created')}</dt><dd className="text-muted">{t('操作の直後、およびサーバー内の定期処理（約10分ごと・冪等）で作成します。外部のcronサービスは不要です。', 'Right after the triggering action, and by an in-process job (about every 10 minutes, idempotent). No external cron service is needed.')}</dd></div>
      </dl>
    </Card>
  );
}

function HelpSection() {
  const { t } = usePrefs();
  const { port } = useApp();
  const items: [string, string][] = [
    [t('作業者：今日の担当を記録する', 'Workers: record today’s work'), t('ホームの「今日の担当」で、作業の行の「完了」を押します。チェックリストがある作業は「点検を開始」→ 各項目で OK / NG / 対象外 → 「点検を完了」。NG は自動で是正・改善に登録されます。', 'On Home, press “Done” on a task row. Tasks with a checklist: “Start check” → OK / NG / N/A per item → “Complete check”. NG items become improvements automatically.')],
    [t('気づきを登録する', 'Report a finding'), t('「是正・改善 → 指摘・改善を登録」。タイトルだけでも登録でき、写真は登録後に追加します。', '“Improvements → New”. A title is enough; add photos afterwards.')],
    [t('是正の流れ', 'The improvement flow'), t('未着手 → 対応中 → 確認待ち → 完了。確認待ちに進めるには「対応内容」が必要です。確認者分離がONの場合、対応した本人以外のリーダー・管理者が完了にします。差し戻し・再開も履歴に残ります。', 'Open → In progress → Awaiting review → Done. “Action taken” is required before review. With reviewer separation on, a leader/admin other than the assignee confirms. Send-backs and reopenings stay in the history.')],
    [t('QRで区画を開く', 'Open a zone by QR'), t('区画の詳細画面でQRラベルを印刷して現場に貼ります。端末のカメラで読むとその区画のページが開きます（ログインが必要）。カメラが使えないときは「作業・点検 → QR・コード」でコードを入力します。', 'Print the QR label on a zone’s page and post it on site. Scanning it opens the zone page (login required). Without a camera, type the code under “Tasks → QR / code”.')],
    [t('オフラインのとき', 'When offline'), t('点検の下書き、作業の完了、是正の登録は端末に保存し、接続が戻ると自動で送信します。画面上部の「未送信」で状態を確認できます。完全なオフライン同期ではないため、一覧の表示には接続が必要です。', 'Checklist drafts, task completions and new improvements are kept on the device and sent when the connection returns. See “unsent” at the top. This is not full offline sync: lists need a connection.')],
    [t('管理者：最初の設定', 'Admins: first setup'), t('① ユーザーを招待 ② 区画・設備を登録しフロアマップに配置 ③ チェックリストを作成して公開 ④ 「予定・当番表 → 定期作業」で周期と当番を設定。', '① Invite users ② register zones and place them on the map ③ create and publish checklists ④ set cycles and rotas under “Schedule → Recurring tasks”.')],
  ];
  return (
    <Card title={t('使い方', 'How to use')}>
      <dl className="space-y-3 text-sm">{items.map(([k, v]) => <div key={k}><dt className="font-semibold">{k}</dt><dd className="text-muted">{v}</dd></div>)}</dl>
      <p className="mt-4 text-xs text-muted">{port.kind === 'demo' ? t('このデモは本番と同じ画面・同じ業務ルールで動きます。違い：ログイン/招待リンク/掲示端末のペアリング/実サーバーとの連携はありません（連携は模擬）。', 'This demo runs the same screens and business rules as production. Differences: no login / invite links / display pairing / real server integration (the integration is a mock).') : t('詳しい手順はリポジトリの docs/ にあります（管理者マニュアル・作業者マニュアル・バックアップ・障害対応）。', 'Detailed guides are in the repository under docs/ (admin manual, worker manual, backup, troubleshooting).')}</p>
    </Card>
  );
}

export function SettingsScreen() {
  const { me } = useApp();
  const { t } = usePrefs();
  const route = useRoute();
  const actor = { id: me.user.id, role: me.user.role, name: me.user.name };
  const admin = can.administer(actor);
  const staff = can.manageWork(actor);
  const all: { key: Section; label: string; show: boolean }[] = [
    { key: 'help', label: t('使い方', 'Help'), show: true },
    { key: 'zones', label: t('区画・設備', 'Zones'), show: staff },
    { key: 'users', label: t('ユーザー・チーム', 'Users & teams'), show: admin },
    { key: 'org', label: t('組織', 'Organisation'), show: admin },
    { key: 'notifications', label: t('通知', 'Notifications'), show: true },
    { key: 'integration', label: t('連携', 'Integrations'), show: true },
    { key: 'signage', label: t('掲示モード', 'Signage'), show: admin },
    { key: 'backup', label: t('バックアップ', 'Backup'), show: admin },
    { key: 'audit', label: t('監査ログ', 'Audit log'), show: admin },
  ];
  const sections = all.filter((s) => s.show);
  const current = sections.find((s) => s.key === route.segments[1])?.key ?? (staff ? 'zones' : 'help');
  return (
    <div className="space-y-4">
      <PageHeader title={t('設定', 'Settings')} sub={t('言語・テーマ・パスワードは右上のアカウントメニューから変更できます。チェックリストは「作業・点検」、定期作業は「予定・当番表」で管理します。', 'Language, theme and password are under the account menu (top right). Checklists live under “Tasks & checks”, recurring tasks under “Schedule & rota”.')} />
      <div className="scroll-x no-print">
        <Seg label={t('設定の項目', 'Settings section')} value={current} onChange={(v) => route.go(`/settings/${v}`, { replace: true })} options={sections.map((s) => ({ value: s.key, label: s.label }))} />
      </div>
      {current === 'org' && <OrgSection />}
      {current === 'users' && <UsersSection />}
      {current === 'zones' && <ZonesSection />}
      {current === 'notifications' && <NotificationsSection />}
      {current === 'integration' && <IntegrationSettings />}
      {current === 'signage' && <SignageSection />}
      {current === 'backup' && <BackupSection />}
      {current === 'audit' && <AuditSection />}
      {current === 'help' && <HelpSection />}
    </div>
  );
}
