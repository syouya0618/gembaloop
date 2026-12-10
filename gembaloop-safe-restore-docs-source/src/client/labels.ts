import type { AppError } from '@/core/errors';

type L = 'ja' | 'en';
type Pair = readonly [ja: string, en: string];
const pick = (p: Pair | undefined, l: L, fallback: string): string => (p ? p[l === 'ja' ? 0 : 1] : fallback);

export type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'neutral';

const STATUS: Record<string, Pair> = { open: ['未着手', 'Open'], in_progress: ['対応中', 'In progress'], review: ['確認待ち', 'Awaiting review'], done: ['完了', 'Done'] };
export const STATUS_TONE: Record<string, Tone> = { open: 'neutral', in_progress: 'info', review: 'warn', done: 'ok' };
export const statusLabel = (s: string, l: L) => pick(STATUS[s], l, s);

const PRIORITY: Record<string, Pair> = { low: ['低', 'Low'], medium: ['中', 'Medium'], high: ['高', 'High'] };
export const PRIORITY_TONE: Record<string, Tone> = { low: 'neutral', medium: 'info', high: 'danger' };
export const priorityLabel = (s: string, l: L) => pick(PRIORITY[s], l, s);

const CATEGORY: Record<string, Pair> = {
  '5s': ['5S', '5S'],
  safety: ['安全', 'Safety'],
  quality: ['品質', 'Quality'],
  efficiency: ['効率', 'Efficiency'],
  environment: ['環境', 'Environment'],
  equipment: ['設備', 'Equipment'],
  cleaning: ['清掃', 'Cleaning'],
  other: ['その他', 'Other'],
};
export const categoryLabel = (s: string, l: L) => pick(CATEGORY[s], l, s);

const ROLE: Record<string, Pair> = { admin: ['管理者', 'Admin'], leader: ['リーダー', 'Leader'], worker: ['作業者', 'Worker'], viewer: ['閲覧者', 'Viewer'] };
export const roleLabel = (s: string, l: L) => pick(ROLE[s], l, s);

const ZONE_STATE: Record<string, Pair> = { ok: ['正常', 'OK'], in_progress: ['対応中', 'In progress'], attention: ['要対応', 'Needs action'], no_data: ['未点検', 'Not inspected'] };
export const ZONE_TONE: Record<string, Tone> = { ok: 'ok', in_progress: 'info', attention: 'danger', no_data: 'neutral' };
export const zoneStateLabel = (s: string, l: L) => pick(ZONE_STATE[s], l, s);

const TASK_KIND: Record<string, Pair> = { cleaning: ['清掃', 'Cleaning'], inspection: ['点検', 'Inspection'], other: ['その他', 'Other'] };
export const taskKindLabel = (s: string, l: L) => pick(TASK_KIND[s], l, s);

const RESULT: Record<string, Pair> = { ok: ['OK', 'OK'], ng: ['NG', 'NG'], na: ['対象外', 'N/A'] };
export const resultLabel = (s: string | null, l: L) => (s === null ? (l === 'ja' ? '未入力' : 'Not answered') : pick(RESULT[s], l, s));

export const WEEKDAYS: Record<L, string[]> = { ja: ['日', '月', '火', '水', '木', '金', '土'], en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] };

const NOTIFY: Record<string, Pair> = {
  task_today: ['本日の担当があります', 'You have a task today'],
  task_assigned: ['担当が割り当てられました', 'A task was assigned to you'],
  improvement_assigned: ['是正・改善の担当になりました', 'An improvement was assigned to you'],
  improvement_overdue: ['期限を過ぎた是正・改善があります', 'An improvement is overdue'],
  improvement_review: ['確認待ちの是正・改善があります', 'An improvement is waiting for review'],
  improvement_status: ['是正・改善の状態が変わりました', 'An improvement changed status'],
  improvement_comment: ['是正・改善にコメントがあります', 'New comment on an improvement'],
  inspection_ng: ['点検でNGがありました', 'An inspection reported NG items'],
  signup_pending: ['承認待ちの利用登録があります', 'A sign-up is waiting for approval'],
};
export const notificationLabel = (kind: string, l: L) => pick(NOTIFY[kind], l, kind);

// ------------------------------------------------------------------ errors
const BY_CODE: Record<string, Pair> = {
  UNAUTHORIZED: ['ログインが必要です', 'Please sign in'],
  FORBIDDEN: ['この操作を行う権限がありません', 'You are not allowed to do this'],
  NOT_FOUND: ['対象が見つかりません（削除されたか、閲覧権限がありません）', 'Not found (deleted, or you have no access)'],
  VALIDATION: ['入力内容を確認してください', 'Please check the input'],
  CONFLICT: ['他の人が先に更新しました。最新の内容を読み込みました。確認してもう一度操作してください', 'Someone else changed this first. The latest version was loaded; please review and retry'],
  INVALID_STATE: ['現在の状態ではこの操作はできません', 'This is not possible in the current state'],
  RATE_LIMITED: ['操作が多すぎます。しばらく待ってからやり直してください', 'Too many requests. Please wait and retry'],
  UPSTREAM: ['連携先から応答を取得できませんでした', 'The connected system did not answer'],
  OFFLINE: ['サーバーに接続できません。通信状態を確認してください', 'Cannot reach the server. Check your connection'],
  INTERNAL: ['サーバーでエラーが発生しました', 'A server error occurred'],
};

/** Japanese wording for the server's specific (English) business messages. Unknown messages fall back to the code text. */
const JA: Record<string, string> = {
  'Describe the action taken before asking for confirmation': '確認を依頼する前に「対応内容」を入力してください',
  'The person who did the work cannot confirm it': '対応した本人は完了確認できません（確認者分離が有効です）',
  'A leader or admin must confirm this': 'リーダーまたは管理者が確認する必要があります',
  'The checklist is incomplete': '未入力または要件を満たしていない項目があります',
  'Past days are closed; the rota cannot be changed afterwards': '過去の日付は確定済みのため変更できません',
  'Past days are closed and cannot be changed': '過去の日付は確定済みのため変更できません',
  'Past days are closed': '過去の日付は確定済みのため変更できません',
  'This task is recorded by completing its checklist': 'この作業はチェックリストの提出で記録します',
  'A future task cannot be recorded yet': '未来の作業はまだ記録できません',
  'A future task cannot be started yet': '未来の作業はまだ開始できません',
  'This task is not published yet': 'この作業はまだ公開されていません',
  'Add at least one item before publishing': '公開するには項目を1つ以上追加してください',
  'Publish the checklist template before scheduling it': 'チェックリストを公開してから予定に組み込んでください',
  'An inspection task needs a checklist template': '点検作業にはチェックリストが必要です',
  'Rotation contains an unknown or inactive member': '当番に無効なメンバーが含まれています',
  'This login is already registered': 'このログインIDは既に登録されています',
  'Only JPEG, PNG or WebP photos are accepted': '写真は JPEG / PNG / WebP のみ登録できます',
  'File is too large (max 10 MB)': 'ファイルが大きすぎます（最大10MB）',
  'The image could not be read': '画像を読み込めませんでした',
  'Workers can only assign an item to themselves': '作業者は自分以外を担当者に設定できません',
  'Only the assignee, the reporter or a leader can change this item': '担当者・登録者・リーダーのみ変更できます',
  'Inventory Hub is not connected': 'Inventory Hub に接続されていません',
  'This origin is not on the server allow-list. Ask the server operator to add it to GL_INTEGRATION_ORIGINS.': 'この接続先はサーバーの許可リストにありません。サーバー管理者が GL_INTEGRATION_ORIGINS に追加してください',
  'Enter the token again when the destination changes': '接続先を変更するときはトークンを再入力してください',
  'The current password is incorrect': '現在のパスワードが違います',
  'Login or password is incorrect': 'ログインIDまたはパスワードが違います',
  'This account is waiting for approval by an administrator': 'このアカウントは管理者の承認待ちです',
  'The setup code is not valid': 'セットアップコードが正しくありません',
  'This link is invalid or has expired': 'このリンクは無効か、期限が切れています',
  'the last active admin cannot be removed': '最後の管理者は無効化・変更できません',
  'Value rejected by data constraint': '入力値がデータの制約に合いません',
  'The demo is already open in another tab': 'デモは別のタブで開かれています。そのタブを閉じてから再読み込みしてください',
  'Only a submitted checklist can be corrected': '提出済みのチェックリストのみ訂正できます',
  'Submitted checklists are records and cannot be deleted': '提出済みのチェックリストは記録のため削除できません',
  'Type RESTORE to confirm replacing all data': '全データを置き換えるには RESTORE と入力してください',
};

export function errorText(e: AppError, l: L): string {
  const generic = pick(BY_CODE[e.code], l, e.message);
  if (l === 'en') return e.message && e.message !== 'Invalid input' ? e.message : generic;
  const specific = JA[e.message];
  if (specific) return specific;
  if (e.code === 'CONFLICT' || e.code === 'OFFLINE' || e.code === 'UNAUTHORIZED' || e.code === 'RATE_LIMITED' || e.code === 'INTERNAL') return generic;
  return generic;
}

// ------------------------------------------------------------------ formatting
/** `YYYY-MM-DD` → localized short date without going through a time zone conversion. */
export function fmtDay(day: string | null | undefined, l: L, opts: { weekday?: boolean; year?: boolean } = {}): string {
  if (!day) return '—';
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const w = opts.weekday ? (l === 'ja' ? `（${WEEKDAYS.ja[wd]}）` : ` ${WEEKDAYS.en[wd]}`) : '';
  if (l === 'ja') return `${opts.year ? `${y}/` : ''}${m}/${d}${w}`;
  return `${opts.year ? `${y}-` : ''}${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}${w}`;
}

export function fmtDateTime(iso: string | null | undefined, l: L, timeZone?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(l === 'ja' ? 'ja-JP' : 'en-GB', { timeZone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
}

export function fmtRate(rate: number | null, l: L): string {
  return rate === null ? (l === 'ja' ? '対象なし' : 'n/a') : `${rate}%`;
}
