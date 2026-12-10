'use client';

import { ExternalLink, KeyRound, Link2, Package, PlugZap, Trash2, Unplug } from 'lucide-react';
import { useEffect, useState } from 'react';
import { can } from '@/core/domain/rules';
import { A, newRequestId, useAction, useApp, useOp, usePrefs, useRoute, useToasts } from '../app';
import { fmtDateTime } from '../labels';
import { Badge, Btn, Card, Dialog, Empty, Field, PageHeader, QueryView } from '../ui';

const STATE: Record<string, { tone: 'ok' | 'warn' | 'danger' | 'neutral'; ja: string; en: string }> = {
  connected: { tone: 'ok', ja: '接続済み', en: 'Connected' },
  untested: { tone: 'warn', ja: '未テスト（接続テストを実行してください）', en: 'Not tested (run the connection test)' },
  failed: { tone: 'danger', ja: '失敗', en: 'Failed' },
  revoked: { tone: 'danger', ja: '失効（相手側でトークンが無効）', en: 'Revoked (token rejected by the peer)' },
  disconnected: { tone: 'neutral', ja: '未接続', en: 'Not connected' },
};

/**
 * Link to the connected Inventory Hub (opens its own, separately authenticated screens in a new tab).
 * The origin is the admin-verified, allow-listed one stored with the connection; nothing but that origin goes into
 * the URL, because the shared contract defines no screen paths on the Inventory Hub side.
 * The demo never issues a link to a real system: it shows a short explanation instead.
 */
export function PeerLink({ status }: { status: { linkOrigin: string | null; status: string; mock: boolean } }) {
  const { t } = usePrefs();
  const [explain, setExplain] = useState(false);
  if (status.mock) {
    return (
      <>
        <Btn small icon={<ExternalLink size={14} aria-hidden />} onClick={() => setExplain(true)}>{t('Inventory Hub を開く', 'Open Inventory Hub')}</Btn>
        <Dialog open={explain} onClose={() => setExplain(false)} title={t('デモでは外部リンクを開きません', 'The demo opens no external link')} footer={<Btn primary onClick={() => setExplain(false)}>{t('閉じる', 'Close')}</Btn>}>
          <p className="text-sm">{t('本番では、管理者が接続設定で確認した Inventory Hub のアドレスが新しいタブで開き、相手側のログインと権限で棚卸しの詳細を確認できます。このデモは模擬連携のため、実在のシステムへのリンクは発行しません。', 'In production this opens the Inventory Hub address the administrator verified in the connection settings, in a new tab, where its own login and permissions apply. This demo uses a mock connection and issues no link to a real system.')}</p>
        </Dialog>
      </>
    );
  }
  if (!status.linkOrigin || status.status !== 'connected' || !/^https?:\/\//.test(status.linkOrigin)) return null;
  return (
    <a className="btn btn-sm" href={status.linkOrigin} target="_blank" rel="noopener noreferrer">
      <ExternalLink size={14} aria-hidden />
      {t('Inventory Hub を開く', 'Open Inventory Hub')}
    </a>
  );
}

/** Settings → Integrations: Inventory Hub connection (we consume), provider tokens (we provide), zone ↔ location links. */
export function IntegrationSettings() {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const { push } = useToasts();
  const admin = can.administer({ id: me.user.id, role: me.user.role, name: me.user.name });
  const status = useOp('integration.status');
  const links = useOp('zoneLinks.list', {}, { enabled: Boolean(status.data?.configured) });
  const tokens = useOp('apiTokens.list', undefined, { enabled: admin });
  const act = useAction();
  const [origin, setOrigin] = useState('');
  const [linkOrigin, setLinkOrigin] = useState('');
  const [token, setToken] = useState('');
  const [tokenName, setTokenName] = useState('');
  const [issued, setIssued] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  useEffect(() => {
    if (status.data?.admin) {
      setOrigin(status.data.admin.origin ?? '');
      setLinkOrigin(status.data.linkOrigin ?? '');
    }
  }, [status.data]);

  const test = async (accept = false) => {
    const r = await act.run(() => port.call('integration.test', { acceptInstanceChange: accept }));
    if (!r) return;
    if (r.ok) {
      setMismatch(false);
      push('ok', t('接続を確認しました', 'Connection verified'));
    } else if (r.reason === 'instance_mismatch') setMismatch(true);
    else push('danger', `${t('接続テストに失敗しました', 'Connection test failed')}: ${r.message}`);
  };

  return (
    <QueryView q={status}>
      {(s) => {
        const st = STATE[s.status] ?? STATE.disconnected;
        return (
          <div className="space-y-4">
            <Card title={<span className="flex items-center gap-2"><Package size={16} aria-hidden />{t('外部連携 / Inventory Hub（任意・読取専用）', 'Integration / Inventory Hub (optional, read-only)')}{s.mock && <Badge tone="info">{t('模擬連携（デモ）', 'Mock (demo)')}</Badge>}</span>}>
              <p className="mb-3 text-sm text-muted">{t('Inventory Hub は棚卸しの正本、GembaLoop は是正・改善の正本です。連携はサーバー間のGETのみで、相手のデータを書き換えることはありません。連携を使わなくても全機能を利用でき、相手が停止していても点検・是正は止まりません。', 'Inventory Hub owns physical counts; GembaLoop owns improvements. The link is server-to-server GET only and never changes the other system. Everything works without it, and an outage on the other side never blocks daily work.')}</p>
              {s.mock && <p className="mb-3 rounded-lg border border-line bg-info-soft p-2 text-sm">{t('このデモの「接続済み」は模擬です。両製品共通の合成フィクスチャを読み込んでおり、外部への通信は一切行いません。', 'In this demo “connected” is a mock: it replays the synthetic fixtures shared by both products and makes no external request.')}</p>}
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted">{t('状態', 'Status')}</dt><dd><Badge tone={st?.tone}>{t(st?.ja ?? '', st?.en ?? '')}</Badge></dd>
                <dt className="text-muted">{t('相手のインスタンスID', 'Peer instance id')}</dt><dd className="font-mono text-xs">{s.remoteInstanceId ?? '—'}</dd>
                <dt className="text-muted">{t('最終取得成功', 'Last successful fetch')}</dt><dd>{fmtDateTime(s.lastOkAt, locale, me.org.timezone)}</dd>
                <dt className="text-muted">{t('最終確認', 'Last checked')}</dt><dd>{fmtDateTime(s.lastCheckedAt, locale, me.org.timezone)}</dd>
                {s.admin?.lastError && <><dt className="text-muted">{t('直近のエラー', 'Last error')}</dt><dd className="text-danger">{s.admin.lastError}</dd></>}
              </dl>
              {!admin && <p className="mt-3 text-xs text-muted">{t('接続の設定は管理者のみ行えます。', 'Only an administrator can configure the connection.')}</p>}
              {admin && s.admin && !s.mock && (
                <form className="mt-4 space-y-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); void act.run(() => port.call('integration.save', { origin, linkOrigin: linkOrigin || null, token: token || undefined }), { ok: t('保存しました。接続テストを実行してください', 'Saved. Now run the connection test') }).then((r) => r && setToken('')); }}>
                  <Field label={t('接続先のorigin（サーバー間通信用）', 'Peer origin (server-to-server)')} hint={s.admin.allowedOrigins.length === 0 ? t('サーバーの許可リスト（環境変数 GL_INTEGRATION_ORIGINS）が空です。サーバー管理者が接続先を追加するまで保存できません。', 'The server allow-list (env GL_INTEGRATION_ORIGINS) is empty. Nothing can be saved until the operator adds the peer origin.') : `${t('許可リスト', 'Allow-list')}: ${s.admin.allowedOrigins.join(', ')}`}>
                    {(id) => <input id={id} className="input" inputMode="url" autoComplete="off" value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="https://inventory.example.internal" />}
                  </Field>
                  <Field label={t('画面リンク用のorigin（任意・空欄なら上と同じ）', 'Origin for browser links (optional; defaults to the above)')}>{(id) => <input id={id} className="input" inputMode="url" autoComplete="off" value={linkOrigin} onChange={(e) => setLinkOrigin(e.target.value)} />}</Field>
                  <Field label={t('相手側で発行した読取トークン（inventory:read）', 'Read token issued by the peer (inventory:read)')} hint={s.admin.hasToken ? t('保存済みです（表示されません）。接続先を変えるとき、または更新するときだけ入力します。', 'Stored (never shown). Enter it only to replace it or when the destination changes.') : t('サーバーで暗号化して保存し、ブラウザ・ログ・URLには出しません。', 'Encrypted on the server; never sent to a browser, a log or a URL.')}>
                    {(id) => <input id={id} className="input font-mono" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />}
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Btn type="submit" primary busy={act.saving} disabled={origin.trim() === ''}>{t('保存', 'Save')}</Btn>
                    {s.configured && <Btn busy={act.saving} icon={<PlugZap size={16} aria-hidden />} onClick={() => test(false)}>{t('接続テスト', 'Test connection')}</Btn>}
                    {s.configured && s.status !== 'disconnected' && <Btn danger busy={act.saving} icon={<Unplug size={16} aria-hidden />} onClick={() => { if (window.confirm(t('切断しますか？トークンとキャッシュを削除します（関連付けは残ります）。', 'Disconnect? The token and cached data are deleted (mappings are kept).'))) void act.run(() => port.call('integration.disconnect', {}), { ok: t('切断しました', 'Disconnected') }); }}>{t('切断', 'Disconnect')}</Btn>}
                  </div>
                  <p className="text-xs text-muted">{t('権限の説明：このトークンでGembaLoopが読むのは、保管場所・品目の名称と、確定出力済みの棚卸し結果だけです。数量の変更や在庫の操作はできません。', 'What the token allows: GembaLoop reads location / item names and exported count results only. It cannot change quantities or stock.')}</p>
                </form>
              )}
            </Card>

            {s.configured && (
              <Card title={<span className="flex items-center gap-2"><Link2 size={16} aria-hidden />{t('区画と保管場所の関連付け', 'Zone ↔ storage location links')}</span>} bodyClass="p-0">
                <QueryView q={links} rows={2}>
                  {(list) => list.length === 0 ? <Empty title={t('関連付けはありません', 'No links yet')} hint={t('区画の詳細画面の「棚卸し」から、保管場所を明示的に関連付けます（名称の自動一致は行いません）。', 'Link locations explicitly from a zone’s page (“Physical count”). Names are never matched automatically.')} /> : (
                    <ul className="divide-y divide-line text-sm">
                      {list.map((l) => (
                        <li key={l.id} className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2">
                          <A to={`/zones/${l.zoneId}`} className="font-semibold hover:underline">{l.zoneCode} {l.zoneName}</A>
                          <span aria-hidden>↔</span>
                          <span className="min-w-0 flex-1 truncate">{l.labelHidden ? t('保管場所名は非表示', 'Storage location name hidden') : (l.label || l.locationId)}</span>
                          {l.orphan && <Badge tone="warn">{t('孤立（現在の接続先と異なるインスタンス）', 'Orphaned (different instance)')}</Badge>}
                          {can.manageWork({ id: me.user.id, role: me.user.role, name: me.user.name }) && <Btn small ghost aria-label={t('関連付けを解除', 'Unlink')} onClick={() => act.run(() => port.call('zoneLinks.remove', { id: l.id }), { ok: t('解除しました', 'Unlinked') })}><Trash2 size={14} aria-hidden /></Btn>}
                        </li>
                      ))}
                    </ul>
                  )}
                </QueryView>
              </Card>
            )}

            {admin && (
              <Card title={<span className="flex items-center gap-2"><KeyRound size={16} aria-hidden />{t('Inventory Hub に渡す読取トークン（improvement:read）', 'Read tokens for Inventory Hub (improvement:read)')}</span>} bodyClass="p-0">
                <p className="border-b border-line px-4 py-3 text-sm text-muted">{t('相手側がこのGembaLoopの是正・改善（共有を許可した短いタイトル・状態・期限のみ）を読むためのトークンです。発行時に一度だけ表示し、サーバーにはハッシュだけを保存します。', 'Lets the peer read improvements from this installation (only the shared short title, status and due date). Shown once; the server stores only a hash.')}</p>
                <QueryView q={tokens} rows={2}>
                  {(list) => list.length === 0 ? <p className="px-4 py-3 text-sm text-muted">{t('トークンはありません。', 'No tokens.')}</p> : (
                    <ul className="divide-y divide-line text-sm">
                      {list.map((k) => (
                        <li key={k.id} className="flex min-h-12 flex-wrap items-center gap-2 px-4 py-2">
                          <span className="font-semibold">{k.name}</span>
                          <span className="min-w-0 flex-1 text-xs text-muted">{t('最終利用', 'Last used')}: {fmtDateTime(k.lastUsedAt, locale, me.org.timezone)} ・ {t('期限', 'Expires')}: {k.expiresAt ? fmtDateTime(k.expiresAt, locale, me.org.timezone) : t('なし', 'never')}</span>
                          {k.revokedAt ? <Badge>{t('失効済み', 'Revoked')}</Badge> : <><Badge tone="ok">{t('有効', 'Active')}</Badge><Btn small danger busy={act.saving} onClick={() => act.run(() => port.call('apiTokens.revoke', { id: k.id }), { ok: t('失効しました', 'Revoked') })}>{t('失効', 'Revoke')}</Btn></>}
                        </li>
                      ))}
                    </ul>
                  )}
                </QueryView>
                <p className="px-4 pt-3 text-xs text-muted">{s.status === 'connected' && s.remoteInstanceId ? t('発行先（確認済み Inventory Hub ID）: ', 'Bound Inventory Hub installation: ') + s.remoteInstanceId : t('先に Inventory Hub への接続を確認してください。', 'Verify the Inventory Hub connection before issuing a token.')}</p>
                <form className="flex flex-wrap items-end gap-2 border-t border-line p-4" onSubmit={(e) => { e.preventDefault(); if (s.status !== 'connected' || !s.remoteInstanceId) return; void act.run(() => port.call('apiTokens.create', { name: tokenName, inventoryInstanceId: s.remoteInstanceId! })).then((r) => r && (setIssued(r.token), setTokenName(''))); }}>
                  <Field label={t('トークンの名前', 'Token name')} className="min-w-48 flex-1">{(id) => <input id={id} className="input" maxLength={80} value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder={t('例：Inventory Hub 本番', 'e.g. Inventory Hub production')} />}</Field>
                  <Btn type="submit" busy={act.saving} disabled={tokenName.trim() === '' || s.status !== 'connected' || !s.remoteInstanceId}>{t('発行（有効期限1年）', 'Issue (valid 1 year)')}</Btn>
                </form>
                <p className="px-4 pb-3 text-xs text-muted">{t('ローテーション：新しいトークンを発行 → 相手側を更新 → 古いトークンを失効。', 'Rotation: issue a new token → update the peer → revoke the old one.')} {t('このインストールのID', 'This installation’s id')}: <span className="font-mono">{status.data?.admin?.instanceId}</span></p>
              </Card>
            )}

            <Dialog open={issued !== null} onClose={() => setIssued(null)} title={t('トークンを発行しました（この画面でのみ表示）', 'Token issued (shown only now)')} footer={<Btn primary onClick={() => setIssued(null)}>{t('控えました', 'I have copied it')}</Btn>}>
              <input className="input font-mono text-sm" readOnly value={issued ?? ''} aria-label="token" onFocus={(e) => e.target.select()} />
              <p className="mt-2 text-xs text-muted">{t('Inventory Hub の連携設定に、このGembaLoopのoriginとあわせて入力してください。', 'Enter it in Inventory Hub’s integration settings together with this installation’s origin.')}</p>
            </Dialog>
            <Dialog open={mismatch} onClose={() => setMismatch(false)} title={t('接続先のインスタンスが変わっています', 'A different instance answered')} footer={<><Btn onClick={() => setMismatch(false)}>{t('やめる', 'Cancel')}</Btn><Btn danger busy={act.saving} onClick={() => test(true)}>{t('確認して切り替える', 'Confirm and switch')}</Btn></>}>
              <p className="text-sm">{t('前回とは別の Inventory Hub（別環境・別組織の可能性）が応答しました。切り替えると、これまでの関連付けは「孤立」と表示され、改めて明示的に関連付ける必要があります。名称による自動引き継ぎは行いません。', 'A different Inventory Hub (possibly another environment or organisation) answered. If you switch, existing links are shown as orphaned and must be re-created explicitly. Nothing is carried over by name.')}</p>
            </Dialog>
          </div>
        );
      }}
    </QueryView>
  );
}

/**
 * Deep link from Inventory Hub: /integrations/inventory-hub/new-issue?instanceId=…&locationId=…&itemId=…
 * Opening the link creates nothing. After login the instance and target are re-validated,
 * then the user fills in and confirms the form; only "登録する" saves.
 */
export function NewIssueFromInventoryScreen() {
  const { port } = useApp();
  const { t } = usePrefs();
  const route = useRoute();
  const { push } = useToasts();
  const act = useAction();
  const instanceId = route.query.get('instanceId') ?? '';
  const locationId = route.query.get('locationId') ?? undefined;
  const itemId = route.query.get('itemId') ?? undefined;
  const valid = /^[0-9a-f-]{36}$/i.test(instanceId) && Boolean(locationId || itemId);
  const ctx = useOp('integration.issueContext', { instanceId: valid ? instanceId : '00000000-0000-4000-8000-000000000000', locationId, itemId }, { enabled: valid });
  const [f, setF] = useState({ title: '', description: '', priority: 'medium' as 'low' | 'medium' | 'high', zoneId: '', dueDate: '', shareTitle: true });
  const [requestId] = useState(newRequestId);
  useEffect(() => {
    if (ctx.data?.ok && ctx.data.zones.length === 1) setF((cur) => (cur.zoneId ? cur : { ...cur, zoneId: ctx.data?.ok ? (ctx.data.zones[0]?.id ?? '') : '' }));
  }, [ctx.data]);
  const save = () =>
    act.run(async () => {
      const r = await port.call('integration.createIssue', { instanceId, locationId: locationId ?? null, itemId: itemId ?? null, title: f.title, description: f.description, priority: f.priority, zoneId: f.zoneId || null, dueDate: f.dueDate || null, shareTitle: f.shareTitle, clientRequestId: requestId });
      push('ok', t('是正・改善を登録しました', 'Improvement registered'));
      route.go(`/improvements/${r.id}`);
    });
  const reasonText: Record<string, [string, string]> = {
    not_connected: ['Inventory Hub との連携が設定されていません。', 'The Inventory Hub integration is not configured.'],
    instance_mismatch: ['このリンクは、接続中のものとは別の Inventory Hub から来ています。', 'This link comes from a different Inventory Hub than the connected one.'],
    unknown_target: ['リンクの保管場所・品目が見つかりません。', 'The location / item in the link was not found.'],
    unreachable: ['Inventory Hub から情報を取得できませんでした。時間をおいて再度お試しください。', 'Inventory Hub could not be reached. Please try again later.'],
  };
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title={t('Inventory Hub から改善を登録', 'Register an improvement from Inventory Hub')} sub={t('リンクを開いただけでは何も登録されません。内容を確認して「登録する」を押すと保存されます。', 'Opening the link registers nothing. Review the form and press “Register” to save.')} />
      {!valid ? (
        <Card><Empty title={t('リンクが正しくありません', 'This link is not valid')} hint={t('instanceId と、locationId または itemId が必要です。', 'instanceId and locationId or itemId are required.')} /></Card>
      ) : (
        <QueryView q={ctx}>
          {(c) => !c.ok ? (
            <Card><Empty title={t('登録を続けられません', 'Cannot continue')} hint={t(...(reasonText[c.reason] ?? reasonText.unreachable) as [string, string])} action={<A to="/improvements/new" className="btn btn-sm">{t('通常の登録画面へ', 'Use the normal form')}</A>} /></Card>
          ) : (
            <Card title={<span className="flex items-center gap-2"><ExternalLink size={16} aria-hidden />{t('参照する対象（Inventory Hub）', 'Referenced target (Inventory Hub)')}</span>}>
              <ul className="mb-4 space-y-1 text-sm">
                {c.location && <li><span className="text-muted">{t('保管場所', 'Location')}: </span><span className="font-semibold">{c.location.name}</span></li>}
                {c.item && <li><span className="text-muted">{t('品目', 'Item')}: </span><span className="font-semibold">{c.item.sku} {c.item.name}</span></li>}
                {c.stale && <li><Badge tone="warn">{t('古い情報（最新を取得できませんでした）', 'Stale (latest could not be fetched)')}</Badge></li>}
              </ul>
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                <Field label={t('タイトル（必須）', 'Title (required)')}>{(id) => <input id={id} className="input" required maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
                <Field label={t('内容', 'Details')}>{(id) => <textarea id={id} className="input" maxLength={4000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <Field label={t('区画（関連付け済みの候補）', 'Zone (linked candidates)')}>{(id) => <select id={id} className="input" value={f.zoneId} onChange={(e) => setF({ ...f, zoneId: e.target.value })}><option value="">{t('（指定しない）', '(none)')}</option>{c.zones.map((z) => <option key={z.id} value={z.id}>{z.code} {z.name}</option>)}</select>}</Field>
                  <Field label={t('優先度', 'Priority')}>{(id) => <select id={id} className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as typeof f.priority })}><option value="low">{t('低', 'Low')}</option><option value="medium">{t('中', 'Medium')}</option><option value="high">{t('高', 'High')}</option></select>}</Field>
                  <Field label={t('期限', 'Due date')}>{(id) => <input id={id} className="input" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />}</Field>
                </div>
                <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={f.shareTitle} onChange={(e) => setF({ ...f, shareTitle: e.target.checked })} />{t('Inventory Hub 側に短いタイトル・状態・期限を表示する', 'Show the short title, status and due date in Inventory Hub')}</label>
                <div className="flex justify-end gap-2"><A to="/improvements" className="btn">{t('キャンセル', 'Cancel')}</A><Btn type="submit" primary busy={act.saving} disabled={f.title.trim() === ''}>{t('登録する', 'Register')}</Btn></div>
              </form>
            </Card>
          )}
        </QueryView>
      )}
    </div>
  );
}
