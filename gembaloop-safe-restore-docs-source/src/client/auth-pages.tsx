'use client';

import { FlaskConical, LogIn, Monitor } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { AppError, type ErrorCode } from '@/core/errors';
import { PrefsProvider, usePrefs, type Locale } from './app';
import { errorText } from './labels';
import { KioskBoardView, type Board } from './screens/misc';
import { Logo } from './shell';
import { Btn, Field, Seg, Skeleton } from './ui';

interface State {
  needsSetup: boolean;
  signupEnabled: boolean;
  orgName: string;
  defaultLocale: Locale;
  authenticated: boolean;
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, body === undefined ? { credentials: 'same-origin', cache: 'no-store' } : { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new AppError('OFFLINE', 'The server could not be reached');
  }
  const json = (await res.json().catch(() => ({}))) as { data?: T; error?: { code?: string; message?: string; detail?: Record<string, unknown> } };
  if (!res.ok) throw new AppError((json.error?.code ?? 'INTERNAL') as ErrorCode, json.error?.message ?? `Request failed (${res.status})`, json.error?.detail ?? undefined);
  return json.data as T;
}

function useAuthState(): State | null {
  const [state, setState] = useState<State | null>(null);
  const { setLocale } = usePrefs();
  useEffect(() => {
    api<State>('/api/v1/auth/state').then(
      (s) => {
        setState(s);
        if (!localStorage.getItem('gl.locale')) setLocale(s.defaultLocale);
      },
      () => setState({ needsSetup: false, signupEnabled: false, orgName: 'GembaLoop', defaultLocale: 'ja', authenticated: false }),
    );
  }, [setLocale]);
  return state;
}

function Frame({ title, children, footer }: { title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const { locale, setLocale, t } = usePrefs();
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-5 p-5">
      <div className="flex items-center justify-between">
        <Logo />
        <Seg label={t('言語', 'Language')} value={locale} onChange={setLocale} options={[{ value: 'ja', label: '日本語' }, { value: 'en', label: 'English' }]} />
      </div>
      <section className="card p-5">
        <h1 className="mb-4 text-lg">{title}</h1>
        {children}
      </section>
      {footer && <div className="text-center text-sm text-muted">{footer}</div>}
    </main>
  );
}

function useSubmit() {
  const { locale } = usePrefs();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <R,>(fn: () => Promise<R>): Promise<R | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      const err = e instanceof AppError ? e : new AppError('INTERNAL', 'Unexpected error');
      const issue = (err.detail?.issues as { message?: string }[] | undefined)?.[0]?.message;
      setError(issue && locale === 'en' ? issue : errorText(err, locale));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

const ErrorLine = ({ error }: { error: string | null }) => (error ? <p role="alert" className="rounded-lg border border-danger bg-danger-soft p-2 text-sm font-semibold text-danger">{error}</p> : null);

/** Only same-site app paths are accepted as a post-login destination (no open redirect). */
const safeNext = (raw: string | null): string => (raw && /^\/app(\/|\?|$)/.test(raw) && !raw.includes('//') ? raw : '/app');

function Login() {
  const { t } = usePrefs();
  const state = useAuthState();
  const s = useSubmit();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  useEffect(() => {
    if (state?.needsSetup) window.location.replace('/setup');
    else if (state?.authenticated) window.location.replace(safeNext(new URLSearchParams(window.location.search).get('next')));
  }, [state]);
  if (!state) return <Frame title={t('ログイン', 'Sign in')}><Skeleton rows={3} /></Frame>;
  return (
    <Frame title={<>{t('ログイン', 'Sign in')} <span className="block text-sm font-normal text-muted">{state.orgName}</span></>} footer={<><Link className="underline" href="/demo" prefetch={false}>{t('登録なしでデモを試す', 'Try the demo without an account')}</Link>{state.signupEnabled && <> ・ <a className="underline" href="/signup">{t('利用登録', 'Request an account')}</a></>}</>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void s.run(() => api('/api/v1/auth/login', { login, password })).then((r) => r !== undefined && window.location.assign(safeNext(new URLSearchParams(window.location.search).get('next')))); }}>
        <Field label={t('ログインID', 'Login')}>{(id) => <input id={id} className="input" autoComplete="username" autoCapitalize="none" required value={login} onChange={(e) => setLogin(e.target.value)} />}</Field>
        <Field label={t('パスワード', 'Password')}>{(id) => <input id={id} className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <ErrorLine error={s.error} />
        <Btn type="submit" primary large busy={s.busy} className="w-full" icon={<LogIn size={18} aria-hidden />}>{t('ログイン', 'Sign in')}</Btn>
        <p className="text-xs text-muted">{t('パスワードを忘れたときは、管理者に再設定リンクの発行を依頼してください。', 'Forgot your password? Ask an administrator for a reset link.')}</p>
      </form>
    </Frame>
  );
}

function PasswordFields({ value, confirm, onChange }: { value: string; confirm: string; onChange: (v: string, c: string) => void }) {
  const { t } = usePrefs();
  return (
    <>
      <Field label={t('パスワード（10文字以上）', 'Password (10+ characters)')}>{(id) => <input id={id} className="input" type="password" autoComplete="new-password" minLength={10} required value={value} onChange={(e) => onChange(e.target.value, confirm)} />}</Field>
      <Field label={t('パスワード（確認）', 'Confirm password')} error={confirm !== '' && confirm !== value ? t('一致していません', 'Does not match') : undefined}>{(id) => <input id={id} className="input" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => onChange(value, e.target.value)} />}</Field>
    </>
  );
}

function Setup() {
  const { t } = usePrefs();
  const state = useAuthState();
  const s = useSubmit();
  const [f, setF] = useState({ code: '', orgName: '', login: '', name: '', password: '', confirm: '' });
  if (state && !state.needsSetup) return <Frame title={t('初期設定は完了しています', 'Setup is already complete')}><a className="btn btn-primary w-full" href="/login">{t('ログインへ', 'Go to sign in')}</a></Frame>;
  return (
    <Frame title={t('初期設定：最初の管理者を作成', 'First-run setup: create the first administrator')}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void s.run(() => api('/api/v1/auth/setup', { code: f.code, orgName: f.orgName, login: f.login, name: f.name, password: f.password })).then((r) => r !== undefined && window.location.assign('/app')); }}>
        <Field label={t('セットアップコード', 'Setup code')} hint={t('サーバーの起動ログに表示されたコード（または環境変数 GL_SETUP_CODE の値）を入力します。', 'The code printed in the server start-up log (or the value of GL_SETUP_CODE).')}>{(id) => <input id={id} className="input font-mono uppercase" autoComplete="off" required value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />}</Field>
        <Field label={t('組織・拠点名', 'Organisation / site name')}>{(id) => <input id={id} className="input" required maxLength={120} value={f.orgName} onChange={(e) => setF({ ...f, orgName: e.target.value })} />}</Field>
        <Field label={t('管理者の名前', 'Administrator name')}>{(id) => <input id={id} className="input" required maxLength={80} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label={t('ログインID（メールアドレスなど）', 'Login (e.g. e-mail address)')}>{(id) => <input id={id} className="input" required minLength={3} autoComplete="username" autoCapitalize="none" value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} />}</Field>
        <PasswordFields value={f.password} confirm={f.confirm} onChange={(password, confirm) => setF({ ...f, password, confirm })} />
        <ErrorLine error={s.error} />
        <Btn type="submit" primary large busy={s.busy} disabled={f.password.length < 10 || f.password !== f.confirm} className="w-full">{t('管理者を作成して開始', 'Create administrator and start')}</Btn>
      </form>
    </Frame>
  );
}

function Redeem({ kind, token }: { kind: 'invite' | 'reset'; token: string }) {
  const { t } = usePrefs();
  const s = useSubmit();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  if (done) return <Frame title={t('設定しました', 'All set')}><p className="mb-3 text-sm">{t('新しいパスワードでログインしてください。', 'Sign in with your new password.')}</p><a className="btn btn-primary w-full" href="/login">{t('ログインへ', 'Go to sign in')}</a></Frame>;
  return (
    <Frame title={kind === 'invite' ? t('招待を受けてパスワードを設定', 'Accept the invitation and set a password') : t('パスワードの再設定', 'Reset your password')}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void s.run(() => api(`/api/v1/auth/${kind}`, { token, password, name: kind === 'invite' && name.trim() ? name : undefined })).then((r) => r !== undefined && setDone(true)); }}>
        {kind === 'invite' && <Field label={t('表示名（変更する場合のみ）', 'Display name (only to change it)')}>{(id) => <input id={id} className="input" maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}</Field>}
        <PasswordFields value={password} confirm={confirm} onChange={(p, c) => { setPassword(p); setConfirm(c); }} />
        <ErrorLine error={s.error} />
        <Btn type="submit" primary large busy={s.busy} disabled={password.length < 10 || password !== confirm} className="w-full">{t('設定する', 'Save')}</Btn>
        <p className="text-xs text-muted">{t('このリンクは1回だけ使えます。', 'This link can be used only once.')}</p>
      </form>
    </Frame>
  );
}

function Signup() {
  const { t } = usePrefs();
  const state = useAuthState();
  const s = useSubmit();
  const [f, setF] = useState({ login: '', name: '', password: '', confirm: '' });
  const [done, setDone] = useState(false);
  if (state && !state.signupEnabled) return <Frame title={t('利用登録は受け付けていません', 'Self-registration is disabled')}><p className="mb-3 text-sm">{t('管理者からの招待リンクが必要です。', 'You need an invite link from an administrator.')}</p><a className="btn w-full" href="/login">{t('ログインへ', 'Go to sign in')}</a></Frame>;
  if (done) return <Frame title={t('登録を受け付けました', 'Request received')}><p className="mb-3 text-sm">{t('管理者が承認するとログインできるようになります。', 'You can sign in once an administrator approves the account.')}</p><a className="btn w-full" href="/login">{t('ログインへ', 'Go to sign in')}</a></Frame>;
  return (
    <Frame title={t('利用登録（承認制）', 'Request an account (approval required)')}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void s.run(() => api('/api/v1/auth/signup', { login: f.login, name: f.name, password: f.password })).then((r) => r !== undefined && setDone(true)); }}>
        <Field label={t('名前', 'Name')}>{(id) => <input id={id} className="input" required maxLength={80} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label={t('ログインID（メールアドレスなど）', 'Login (e.g. e-mail address)')}>{(id) => <input id={id} className="input" required minLength={3} autoComplete="username" autoCapitalize="none" value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} />}</Field>
        <PasswordFields value={f.password} confirm={f.confirm} onChange={(password, confirm) => setF({ ...f, password, confirm })} />
        <ErrorLine error={s.error} />
        <Btn type="submit" primary large busy={s.busy} disabled={f.password.length < 10 || f.password !== f.confirm} className="w-full">{t('登録を申請', 'Submit request')}</Btn>
      </form>
    </Frame>
  );
}

function Landing() {
  const { t } = usePrefs();
  const state = useAuthState();
  return (
    <Frame title={t('現場の「気づき → 是正 → 定着」を回しつづける', 'Keep the loop turning: notice → fix → sustain')} footer={t('自己ホスト・オープンソース（MIT）。名称「GembaLoop」は仮称です。', 'Self-hosted, open source (MIT). “GembaLoop” is a working title.')}>
      <p className="mb-4 text-sm text-muted">{t('5S、日次作業、点検、異常、是正、改善、振り返りを1つにまとめた、小さな工場・倉庫・店舗・工房向けのツールです。', 'One tool for 5S, daily work, inspections, findings, corrective actions, kaizen and retrospectives — for small factories, warehouses, shops and workshops.')}</p>
      <div className="space-y-2">
        <a className="btn btn-primary btn-lg w-full" href={state?.needsSetup ? '/setup' : '/app'}><LogIn size={18} aria-hidden />{state?.needsSetup ? t('初期設定を始める', 'Start first-run setup') : state?.authenticated ? t('アプリを開く', 'Open the app') : t('ログイン', 'Sign in')}</a>
        <Link className="btn btn-lg w-full" href="/demo" prefetch={false}><FlaskConical size={18} aria-hidden />{t('登録なしでデモを試す', 'Try the demo (no account)')}</Link>
        <a className="btn w-full" href="/kiosk"><Monitor size={16} aria-hidden />{t('掲示モード（表示端末）', 'Signage mode (display device)')}</a>
      </div>
    </Frame>
  );
}

/** /kiosk — runs on the wall display. Pairs with a short code, then shows the read-only board and refreshes it. */
function Kiosk() {
  const { t, locale } = usePrefs();
  const s = useSubmit();
  const [board, setBoard] = useState<Board | null>(null);
  const [paired, setPaired] = useState<boolean | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  useEffect(() => {
    let live = true;
    const load = () =>
      api<Board>('/api/v1/kiosk/board').then(
        (b) => {
          if (!live) return;
          setBoard(b);
          setPaired(true);
          setLastError(null);
        },
        (e: unknown) => {
          if (!live) return;
          if (e instanceof AppError && e.code === 'UNAUTHORIZED') {
            setPaired(false);
            setBoard(null);
          } else setLastError(e instanceof AppError ? errorText(e, locale) : 'error');
        },
      );
    void load();
    const id = window.setInterval(load, 30_000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [locale, paired]);
  if (paired === false) {
    return (
      <Frame title={t('掲示モード：端末のペアリング', 'Signage mode: pair this display')} footer={<Link className="underline" href="/" prefetch={false}>{t('トップへ', 'Home')}</Link>}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void s.run(() => api('/api/v1/kiosk/pair', { code })).then((r) => r !== undefined && setPaired(null)); }}>
          <Field label={t('ペアリングコード（8文字）', 'Pairing code (8 characters)')} hint={t('管理者が「設定 → 掲示モード」で発行します。', 'An administrator issues it under Settings → Signage.')}>{(id) => <input id={id} className="input text-center font-mono text-2xl uppercase tracking-[0.3em]" maxLength={8} autoComplete="off" autoCapitalize="characters" required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />}</Field>
          <ErrorLine error={s.error} />
          <Btn type="submit" primary large busy={s.busy} disabled={code.trim().length !== 8} className="w-full">{t('ペアリング', 'Pair')}</Btn>
        </form>
      </Frame>
    );
  }
  if (!board) return <main className="p-6" role="status"><Logo /><div className="mt-4"><Skeleton rows={5} /></div>{lastError && <p className="mt-4 text-sm text-danger">{lastError}</p>}</main>;
  return <main className="mx-auto max-w-[1800px] p-4 lg:p-8"><KioskBoardView board={board} lastError={lastError} /></main>;
}

export type AuthMode = 'landing' | 'login' | 'setup' | 'signup' | 'invite' | 'reset' | 'kiosk';

export function AuthPage({ mode, token }: { mode: AuthMode; token?: string }) {
  return (
    <PrefsProvider initialLocale="ja">
      {mode === 'landing' && <Landing />}
      {mode === 'login' && <Login />}
      {mode === 'setup' && <Setup />}
      {mode === 'signup' && <Signup />}
      {(mode === 'invite' || mode === 'reset') && <Redeem kind={mode} token={token ?? ''} />}
      {mode === 'kiosk' && <Kiosk />}
    </PrefsProvider>
  );
}
