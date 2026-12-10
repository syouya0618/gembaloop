# クイックスタート / Quick start

## 0. 用語（はじめての方へ）

| 用語                   | 意味                                                                           |
| ---------------------- | ------------------------------------------------------------------------------ |
| 棚卸し回               | ある日・期間に行う棚卸しのまとまり。「入力受付中 → 締了済み → 出力済み」と進む |
| 明細                   | 「どの品目が・どこに・いくつ」の1行                                            |
| 未入力 / 0             | 未入力＝まだ数えていない。0＝数えた結果ゼロ。別物として扱います                |
| 管理者・作業者・閲覧者 | 管理者は設定と締了・出力、作業者は入力、閲覧者は見るだけ                       |
| ターミナル             | 文字でコマンドを入力する画面（Windows は「PowerShell」、Mac は「ターミナル」） |

## 1. まず体験する（デモ）— 約5分

必要なもの：[Node.js](https://nodejs.org/) 22.18 以上（LTS 推奨）。

```bash
git clone <このリポジトリのURL> inventory-hub
cd inventory-hub
corepack enable          # pnpm を有効にする（初回のみ）
pnpm install
pnpm build               # アプリを組み立てる（1〜2分）
pnpm start               # サーバーを起動
```
ブラウザで <http://localhost:3000/demo> を開きます。架空データで全機能を試せます。
データはそのブラウザの中だけに保存され、サーバーには送られません。ダッシュボードの「デモの進め方」が
スキャン → 数量 → 重複確認 → 締めて確定・CSV 出力 を案内し、「最初からやり直す」（または 設定 → デモを初期化）で元に戻せます。

> うまくいかない：`node -v` が 22.18 未満なら Node.js を更新。`corepack` が無いと言われたら `npm install -g pnpm`。

## 2. 共有して使う（1台のPCをサーバーにする）— 約15分

```bash
cp env.example .env.local      # Windows PowerShell: Copy-Item env.example .env.local
pnpm build
pnpm start
```
`.env.local` の `DATABASE_URL=pglite:./data/inventory-hub` により、データベースサーバーなしでデータを `data/` に保存します。

1. ターミナルに表示される **セットアップコード**（例 `7KQ2M-X9D4P`）を控える。
2. <http://localhost:3000> を開く → 「初回セットアップ」にコード、ワークスペース名、管理者のログインID・表示名・パスワード（10文字以上）を入力。
3. 「新規棚卸し回」が開きます。まだ品目がなければいったん閉じて次へ。

![初回セットアップ後の画面例](../images/sessions.png)

## 3. 最初の棚卸し — 約15分

1. **マスタ管理 → CSV取り込み**：「テンプレートCSV」をダウンロードし、Excel で品番・品名・単位・区分・場所を入力して保存（CSV UTF-8 または Shift_JIS のどちらでも可）→ ファイルを選び「プレビュー」→ 内容を確認して「取り込む」。
   少数なら **マスタ管理 → 品目 → 品目を追加** でも登録できます。
2. **棚卸し回 → 新規棚卸し回**：名前と締切日を入力。「品目マスタの有効な品目を入力対象として準備する」にチェックすると、品目ごとの「未入力」の明細が作られ、入力率が表示されます。
3. **利用者**（管理者のメニュー。スマホでは「その他」→「利用者」）：作業者を招待し、表示されたリンクを本人に渡す（LINE・メール・印刷など）。
   **招待の前に**、このPCのIPアドレスで画面を開き直してください（例 `http://192.168.1.10:3000`）。`localhost` のまま発行したリンクは他の端末では開けません（画面にも警告が出ます）。
4. 作業者は iPad・スマホでリンクを開いてアカウントを作成 → **棚卸し入力** で数量を入力。
5. **重複確認** で同じ品番の明細を確認 → **棚卸し回 → 締了する** → **確定出力** → CSV（Excel 向け）または JSON をダウンロード。

他の端末からは `http://<このPCのIPアドレス>:3000` で開けます。**カメラでのバーコード読み取りには HTTPS が必要** です（[self-hosting.md](../deployment/self-hosting.md#https)）。HTTPS がなくても、写真からの読み取りと手入力は使えます。

---

## English

### Try the demo (≈5 min)

Requires Node.js 22.18+. `git clone … && cd inventory-hub && corepack enable && pnpm install && pnpm build && pnpm start`, then open
<http://localhost:3000/demo>. Fictional data, stored only in your browser. The guide on the dashboard walks through
scan → quantity → duplicate check → close and final CSV; **Start over** (or _Settings_) restores the sample data.

### Share with your team on one computer (≈15 min)

`cp env.example .env.local` (keeps `DATABASE_URL=pglite:./data/inventory-hub`), `pnpm build`, `pnpm start`.
Copy the **setup code** printed in the terminal, open <http://localhost:3000>, and create the administrator.

### Your first count

1. _Master data → CSV import_: download the template, fill it in Excel, preview, import (or add items one by one).
2. _Count sessions → New count session_; tick "prepare all active items" to get a completion rate.
3. _Users_: invite workers and hand them the link.
4. Workers count on tablets/phones (_Count_). 5. Review _Duplicates_, _Close_, _Final export_, download CSV/JSON.

The camera needs HTTPS; reading from a photo and typing always work.
