'use client';

import { BarChart3, Bell, CalendarDays, ClipboardCheck, CloudOff, FlaskConical, Home, Images, LogOut, Map as MapIcon, Menu, RotateCcw, Settings, UploadCloud, UserRound, Wrench } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { A, clearQueryCache, invalidate, useApp, useOnline, usePrefs, useRoute, useToasts } from './app';
import { errorText, fmtDay, roleLabel } from './labels';
import { clearLocalWork, discard, flush, overwriteDraft, useOutbox } from './outbox';
import { Badge, Btn, cx, Dialog, Field, Seg } from './ui';
import { isAppError } from '@/core/errors';

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2 font-extrabold tracking-wide">
      <svg width="34" height="20" viewBox="0 0 34 20" aria-hidden>
        <rect x="1.5" y="1.5" width="19" height="17" rx="8.5" fill="none" stroke="var(--accent)" strokeWidth="3" />
        <rect x="13.5" y="1.5" width="19" height="17" rx="8.5" fill="none" stroke="var(--accent)" strokeWidth="3" opacity="0.55" />
      </svg>
      {!compact && <span className="text-[0.95rem]">GEMBA LOOP</span>}
    </span>
  );
}

function useNav() {
  const { t } = usePrefs();
  return [
    { to: '/', icon: Home, label: t('ホーム', 'Home'), match: (s: string[]) => s.length === 0 },
    { to: '/tasks', icon: ClipboardCheck, label: t('作業・点検', 'Tasks & checks'), match: (s: string[]) => ['tasks', 'inspections', 'templates'].includes(s[0] ?? '') },
    { to: '/improvements', icon: Wrench, label: t('是正・改善', 'Improvements'), match: (s: string[]) => s[0] === 'improvements' },
    { to: '/map', icon: MapIcon, label: t('フロアマップ', 'Floor map'), match: (s: string[]) => ['map', 'zones'].includes(s[0] ?? '') },
    { to: '/schedule', icon: CalendarDays, label: t('予定・当番表', 'Schedule & rota'), match: (s: string[]) => s[0] === 'schedule' },
    { to: '/records', icon: Images, label: t('写真・記録', 'Photos & records'), match: (s: string[]) => s[0] === 'records' },
    { to: '/reports', icon: BarChart3, label: t('レポート', 'Reports'), match: (s: string[]) => s[0] === 'reports' },
    { to: '/settings', icon: Settings, label: t('設定', 'Settings'), match: (s: string[]) => ['settings', 'signage', 'help', 'integrations'].includes(s[0] ?? '') },
  ];
}

function OutboxDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const { mine: items, others } = useOutbox(me.user.id);
  const { push } = useToasts();
  const [busy, setBusy] = useState(false);
  const resend = async () => {
    setBusy(true);
    const r = await flush(port, me.user.id);
    setBusy(false);
    invalidate();
    push(r.remaining === 0 ? 'ok' : 'info', r.remaining === 0 ? t('すべて送信しました', 'Everything was sent') : t(`${r.sent}件送信、${r.remaining}件が残っています`, `${r.sent} sent, ${r.remaining} still waiting`));
  };
  return (
    <Dialog open={open} onClose={onClose} title={t('この端末で未送信の記録', 'Records waiting on this device')} footer={<Btn primary busy={busy} icon={<UploadCloud size={16} aria-hidden />} onClick={resend} disabled={items.length === 0}>{t('再送する', 'Send now')}</Btn>}>
      <p className="mb-3 text-sm text-muted">{t('ここにある記録はまだサーバーに保存されていません。接続が戻ると自動で再送します。', 'These records are not on the server yet. They are resent automatically when the connection returns.')}</p>
      {others > 0 && <p className="mb-3 rounded-lg border border-line bg-panel2 p-2 text-xs text-muted">{t(`この端末には、別のユーザーが記録した未送信の記録が ${others} 件あります。記録した本人がログインすると送信されます（他の人の名前で送信されることはありません）。`, `${others} unsent record(s) of another user are parked on this device. They are sent when that person signs in (never under someone else’s name).`)}</p>}
      {items.length === 0 ? (
        <p className="text-sm">{t('未送信の記録はありません。', 'Nothing is waiting.')}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((i) => (
            <li key={i.id} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{i.label}</span>
                {i.problem ? <Badge tone="danger">{i.problem.kind === 'conflict' ? t('競合', 'Conflict') : t('送信できません', 'Rejected')}</Badge> : <Badge tone="warn">{t('未送信', 'Not sent')}</Badge>}
              </div>
              {i.problem && <p className="mt-1 text-xs text-muted">{i.problem.kind === 'conflict' ? t('サーバー側の内容が先に更新されています。どちらを残すか選んでください。', 'The server copy changed first. Choose which one to keep.') : i.problem.message}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                {i.problem?.kind === 'conflict' && i.name === 'inspections.saveDraft' && (
                  <Btn small onClick={() => overwriteDraft(port, i).then(() => { invalidate(); push('ok', t('この端末の内容で上書きしました', 'Overwritten with this device’s copy')); }, (e) => push('danger', isAppError(e) ? errorText(e, locale) : String(e)))}>
                    {t('この端末の内容で上書き', 'Keep mine')}
                  </Btn>
                )}
                <Btn small danger onClick={() => discard(i.id)}>
                  {i.problem?.kind === 'conflict' ? t('サーバーの内容を使う（破棄）', 'Use the server copy (discard)') : t('破棄', 'Discard')}
                </Btn>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function AccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { port, me } = useApp();
  const { t, locale, setLocale, theme, setTheme } = usePrefs();
  const { push } = useToasts();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const { mine: unsent } = useOutbox(me.user.id);
  const logout = async () => {
    await port.logout();
    clearLocalWork(me.user.id);
    clearQueryCache();
    if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
    navigator.serviceWorker?.controller?.postMessage({ type: 'logout' });
    window.location.assign(port.kind === 'demo' ? '/' : '/login');
  };
  const changePw = async () => {
    if (!port.changePassword) return;
    setBusy(true);
    try {
      await port.changePassword(cur, next);
      setCur('');
      setNext('');
      push('ok', t('パスワードを変更しました', 'Password changed'));
    } catch (e) {
      push('danger', isAppError(e) ? errorText(e, locale) : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('アカウント', 'Account')}
      footer={
        // Unsent records would be removed from the device: the button says so instead of doing it silently.
        <Btn danger={unsent.length > 0} icon={<LogOut size={16} aria-hidden />} onClick={logout}>
          {port.kind === 'demo' ? t('デモを終了', 'Leave demo') : unsent.length > 0 ? t(`未送信 ${unsent.length} 件を破棄してログアウト`, `Discard ${unsent.length} unsent and sign out`) : t('ログアウト', 'Sign out')}
        </Btn>
      }
    >
      <div className="space-y-4">
        {unsent.length > 0 && (
          <p role="alert" className="rounded-lg border border-warn bg-warn-soft p-2 text-sm text-warn">
            {t(`この端末に未送信の記録が ${unsent.length} 件あります。ログアウトすると破棄されます。接続が戻るのを待てば自動で送信されます。`, `${unsent.length} record(s) on this device have not been sent yet. Signing out discards them; they are sent automatically once the connection returns.`)}
          </p>
        )}
        <p className="text-sm">
          <span className="font-semibold">{me.user.name}</span> <Badge>{roleLabel(me.user.role, locale)}</Badge>
        </p>
        <div>
          <span className="label">{t('言語', 'Language')}</span>
          <Seg label={t('言語', 'Language')} value={locale} onChange={(l) => { setLocale(l); void port.call('profile.update', { locale: l }).catch(() => undefined); }} options={[{ value: 'ja', label: '日本語' }, { value: 'en', label: 'English' }]} />
        </div>
        <div>
          <span className="label">{t('テーマ', 'Theme')}</span>
          <Seg label={t('テーマ', 'Theme')} value={theme} onChange={(th) => { setTheme(th); void port.call('profile.update', { theme: th }).catch(() => undefined); }} options={[{ value: 'system', label: t('システム', 'System') }, { value: 'dark', label: t('ダーク', 'Dark') }, { value: 'light', label: t('ライト', 'Light') }]} />
        </div>
        {port.changePassword && (
          <form className="space-y-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); void changePw(); }}>
            <p className="text-sm font-semibold">{t('パスワード変更', 'Change password')}</p>
            <Field label={t('現在のパスワード', 'Current password')}>{(id) => <input id={id} className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />}</Field>
            <Field label={t('新しいパスワード（10文字以上）', 'New password (10+ characters)')}>{(id) => <input id={id} className="input" type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
            <Btn type="submit" small busy={busy} disabled={!cur || next.length < 10}>{t('変更する', 'Change')}</Btn>
          </form>
        )}
      </div>
    </Dialog>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { port, me } = useApp();
  const { t, locale } = usePrefs();
  const route = useRoute();
  const nav = useNav();
  const online = useOnline();
  const { mine: outbox, others: parked } = useOutbox(me.user.id);
  const [menu, setMenu] = useState(false);
  const [account, setAccount] = useState(false);
  const [outboxOpen, setOutboxOpen] = useState(false);

  useEffect(() => {
    // Only what THIS user recorded is resent; another person's parked records wait for that person.
    if (online && outbox.some((i) => !i.problem)) void flush(port, me.user.id).then((r) => r.sent > 0 && invalidate());
  }, [online, port, outbox, me.user.id]);
  useEffect(() => setMenu(false), [route.path]);

  const links = (onClick?: () => void) =>
    nav.map((n) => (
      <A key={n.to} to={n.to} className="navlink" aria-current={n.match(route.segments) ? 'page' : undefined} onClick={onClick}>
        <n.icon size={18} aria-hidden />
        {n.label}
      </A>
    ));
  const tabs = [nav[0], nav[1], nav[2], nav[3]].filter((x): x is NonNullable<typeof x> => Boolean(x));

  return (
    <div className="min-h-dvh lg:pl-56">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-panel focus:p-2">
        {t('本文へ移動', 'Skip to content')}
      </a>
      <aside className="no-print fixed inset-y-0 left-0 z-40 hidden w-56 flex-col border-r border-line bg-panel lg:flex">
        <A to="/" className="flex h-14 items-center border-b border-line px-4" aria-label="GEMBA LOOP">
          <Logo />
        </A>
        <nav className="flex-1 space-y-1 overflow-y-auto p-2" aria-label={t('メインメニュー', 'Main menu')}>
          {links()}
        </nav>
        <div className="border-t border-line p-3 text-xs text-muted">
          <p className="truncate font-semibold text-ink">{me.org.name}</p>
          <p>{port.kind === 'demo' ? t('デモ（ブラウザ内データ）', 'Demo (in-browser data)') : t('自己ホスト', 'Self-hosted')}</p>
        </div>
      </aside>

      <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-panel px-3 lg:px-6">
        <button type="button" className="btn btn-ghost btn-sm lg:hidden" onClick={() => setMenu(true)} aria-label={t('メニューを開く', 'Open menu')}>
          <Menu size={20} aria-hidden />
        </button>
        <A to="/" className="lg:hidden" aria-label="GEMBA LOOP">
          <Logo compact />
        </A>
        <p className="hidden min-w-0 truncate text-sm text-muted sm:block">
          <span className="font-semibold text-ink">{me.org.name}</span> ・ {fmtDay(me.today, locale, { weekday: true, year: true })}
        </p>
        <div className="ml-auto flex items-center gap-1">
          {(outbox.length > 0 || parked > 0) && (
            <button type="button" className="badge tone-warn min-h-9 px-3" onClick={() => setOutboxOpen(true)}>
              <UploadCloud size={14} aria-hidden />
              {outbox.length > 0 ? t(`未送信 ${outbox.length}`, `${outbox.length} unsent`) : t('他ユーザーの未送信あり', 'Parked records')}
            </button>
          )}
          {/* Accessible names are built from the visible text plus screen-reader-only words (never a diverging aria-label). */}
          <A to="/notifications" className="btn btn-ghost btn-sm relative">
            <Bell size={19} aria-hidden />
            <span className="sr-only">{t('通知', 'Notifications')}</span>
            {me.unread > 0 && (
              <span className="absolute right-1 top-1 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] font-bold leading-4 text-white">
                <span className="sr-only">{t('未読', 'unread')} </span>
                {me.unread > 9 ? '9+' : me.unread}
              </span>
            )}
          </A>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAccount(true)}>
            <UserRound size={19} aria-hidden />
            <span className="sr-only">{t('アカウント', 'Account')}</span>
            <span className="hidden max-w-32 truncate md:inline">{me.user.name}</span>
          </button>
        </div>
      </header>

      {port.demo && (
        <div className="no-print flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-info-soft px-3 py-2 text-sm lg:px-6">
          <span className="flex items-center gap-1 font-semibold text-info">
            <FlaskConical size={16} aria-hidden />
            {t('デモ', 'Demo')}
          </span>
          <span className="text-ink">{t('合成データ・このブラウザ内のみ保存。サーバーへは送信されません。', 'Synthetic data, stored only in this browser. Nothing is sent to a server.')}</span>
          <label className="ml-auto flex items-center gap-2">
            <span className="text-xs font-semibold text-muted">{t('役割を切替', 'View as')}</span>
            <select className="input !min-h-9 !w-auto !py-0 text-sm" value={port.demo.current} onChange={(e) => port.demo?.switchPersona(e.target.value)}>
              {port.demo.personas.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name} — {roleLabel(p.role, locale)}
                </option>
              ))}
            </select>
          </label>
          <Btn small icon={<RotateCcw size={14} aria-hidden />} onClick={() => { if (window.confirm(t('デモのデータを初期状態に戻しますか？', 'Reset the demo data to its initial state?'))) void port.demo?.reset(); }}>
            {t('リセット', 'Reset')}
          </Btn>
        </div>
      )}
      {!online && (
        <div role="status" className="no-print flex items-center gap-2 border-b border-line bg-warn-soft px-3 py-2 text-sm text-warn lg:px-6">
          <CloudOff size={16} aria-hidden />
          {t('オフラインです。画面は最後に取得した内容です。点検の下書き・作業完了・是正の登録は端末に保存し、接続が戻ると送信します。', 'You are offline. Screens show the last loaded data. Checklist drafts, task completions and new improvements are kept on this device and sent when the connection returns.')}
        </div>
      )}

      <main id="main" className="mx-auto w-full max-w-[1400px] px-3 pb-24 pt-4 lg:px-6 lg:pb-8">
        {children}
      </main>

      <nav className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label={t('クイックメニュー', 'Quick menu')}>
        {tabs.map((n) => (
          <A key={n.to} to={n.to} aria-current={n.match(route.segments) ? 'page' : undefined} className={cx('flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold', n.match(route.segments) ? 'text-accent' : 'text-muted')}>
            <n.icon size={20} aria-hidden />
            {n.label}
          </A>
        ))}
        <button type="button" onClick={() => setMenu(true)} className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-muted">
          <Menu size={20} aria-hidden />
          {t('メニュー', 'Menu')}
        </button>
      </nav>

      <Dialog open={menu} onClose={() => setMenu(false)} title={<Logo />}>
        <nav className="space-y-1" aria-label={t('メインメニュー', 'Main menu')}>
          {links(() => setMenu(false))}
        </nav>
      </Dialog>
      <AccountDialog open={account} onClose={() => setAccount(false)} />
      <OutboxDialog open={outboxOpen} onClose={() => setOutboxOpen(false)} />
    </div>
  );
}
