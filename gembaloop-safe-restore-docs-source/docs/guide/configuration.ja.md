# 設定

[English](configuration.md)

GembaLoop の設定は 2 か所にあります。

- **環境変数**: サーバー起動時に一度だけ読み込まれます（[`src/server/config.ts`](../../src/server/config.ts)）。データベース、秘密情報、保存先、連携の許可リストを扱います。変更後は再起動が必要です。
- **アプリ内の設定**（設定 → 組織）: データベースに保存されます。組織名、タイムゾーン、言語、定休曜日、運用ルールの切り替えを扱います。

## 環境変数

### 実運用で必須

| 変数 | 既定値 | 意味 |
|---|---|---|
| `DATABASE_URL` | — | すべてのリクエストで使う PostgreSQL 接続。このロールは `SET ROLE gl_app` を実行できる必要があります。`GL_DB=pglite` 以外では必須です |
| `MIGRATION_DATABASE_URL` | `DATABASE_URL` の値 | オーナー接続。起動時のマイグレーション、バックアップの出力、復元にだけ使います |
| `GL_SECRET_KEY` | — | 32 文字以上のランダムな文字列。CSRF トークンの署名と、保存する連携トークンの暗号化に使います。PostgreSQL を使う本番では、未設定だとサーバーは起動を拒否します |
| `GL_PUBLIC_ORIGIN` | `http://localhost:3000` | 利用者がアプリを開くときの URL（末尾のスラッシュなし）。QR コードとリンクに使います。`https://` で始まる場合、セッション Cookie に `Secure` が付きます |

秘密情報はそれぞれ `openssl rand -hex 32` で生成してください。

### 任意

| 変数 | 既定値 | 意味 |
|---|---|---|
| `GL_SETUP_CODE` | （未設定） | 初回セットアップコードを固定する場合に指定します（8 文字以上）。未設定の場合は、初回起動時にランダムなコードがサーバーのログに出力されます |
| `GL_TRUST_PROXY` | `0` | 自分で管理しているリバースプロキシの背後にあるときだけ `1` にします。サーバーは `X-Forwarded-For` の**末尾**の要素（自分のプロキシが追記したアドレス）をレート制限のキーに使い、同一オリジンの確認では `X-Forwarded-Host` を信頼するようになります |
| `GL_DATA_DIR` | `./data`（Docker イメージでは `/data`） | アップロードした写真（`blobs/`）と、PGlite モードの組み込みデータベース（`pglite/`）を置くディレクトリ |
| `GL_BLOB_STORE` | `fs` | `fs` は写真を `GL_DATA_DIR/blobs` 以下のファイルとして保存します。`db` は `gl.blobs` テーブルに保存します |
| `GL_MIGRATE_ON_START` | `1` | `0` にすると、起動時のマイグレーション適用を行いません（その場合は `pnpm db:migrate` を自分で実行します） |
| `GL_INTEGRATION_ORIGINS` | （空） | 管理者が Inventory Hub として接続できるオリジンをカンマ区切りで指定します。例: `https://inventory.example.internal`。空の場合、連携は設定できません |
| `GL_INTEGRATION_PRIVATE_HOSTS` | （空） | 上のリストのうち、プライベート（LAN）アドレスへの名前解決を許可するホスト名をカンマ区切りで指定します |

真偽値の変数は `1`、`true`、`0`、`false`、または空の値を受け付けます。任意の変数が「存在するが空」の場合は、未設定として扱われます。`.env` で空欄のままにした設定について Docker Compose が渡すのは、この形です。

### 開発・評価専用

実データでは絶対に使わないでください。

| 変数 | 意味 |
|---|---|
| `GL_DB` | `postgres` または `pglite`。`pglite` は単一プロセスの組み込みデータベースで、`GL_DATA_DIR/pglite` に保存されます。未設定の場合は、`DATABASE_URL` があるか `NODE_ENV=production` なら `postgres`、それ以外は `pglite` になります |
| `GL_SEED_SAMPLE` | `1` にすると、データベースが空のときに合成のサンプルデータとサンプルログインを読み込みます |
| `GL_ALLOW_LOOPBACK_HTTP` | `1` にすると、ローカルでの結合テスト用に、ループバック上の Inventory Hub への平文 `http://` を許可します |
| `GL_PGLITE_MEMORY` | `1` にすると、PGlite のデータベースをディスクではなくメモリ上に保持します（[`src/server/runtime.ts`](../../src/server/runtime.ts) が直接読みます） |

`GL_DB=pglite` の場合、サーバーは `GL_SECRET_KEY` なしで起動し、公開されている固定の開発用キーを使います。組み込みデータベースは、ローカルでの評価、開発、自動テストのためだけにあります。`GL_SEED_SAMPLE=1` は、そこにサンプルデータとサンプルログインを追加します。

### Docker Compose 専用

以下はアプリではなく [`docker-compose.yml`](../../docker-compose.yml) が読みます。ひな形は [`docker/env.example`](../../docker/env.example) です。

| 変数 | 既定値 | 意味 |
|---|---|---|
| `GL_DB_OWNER_PASSWORD` | —（必須） | データベースのオーナーロール `gemba_owner` のパスワード |
| `GL_DB_APP_PASSWORD` | —（必須） | 権限を絞ったログインロール `gemba_app` のパスワード |
| `GL_PORT` | `3000` | ホスト側のポート。`127.0.0.1` にバインドされます |

2 つのデータベースパスワードには 16 進文字だけを使ってください。エスケープなしで接続 URL に埋め込まれるためです。

Compose ファイルは `GL_SECRET_KEY`、`GL_PUBLIC_ORIGIN`、`GL_TRUST_PROXY`、`GL_INTEGRATION_ORIGINS`、`GL_INTEGRATION_PRIVATE_HOSTS`、`GL_SETUP_CODE` をアプリのコンテナーに渡します。それ以外のアプリ用変数（`GL_BLOB_STORE` や `GL_MIGRATE_ON_START` など）は渡されません。使う場合は、`app` サービスの `environment:` に追記してください。

### 開発ツール用

| 変数 | 使う場所 | 意味 |
|---|---|---|
| `GL_TEST_DATABASE_URL` | `pnpm test` | 結合テストを PGlite ではなく実際の PostgreSQL で実行します。`pnpm test:postgres:local` は自動で設定します |
| `GL_WRITE_GENERATED` | `pnpm openapi` | `docs/api/operations.json` と `contract/openapi.open-factory-link.json` を再生成します |
| `GL_E2E_PORT` | `pnpm test:e2e` | Playwright が起動するサーバーのポート（既定は `3210`） |
| `GL_STANDALONE` | `pnpm build` | `1` にすると、自己完結型の Next.js `standalone` 出力でビルドします。Dockerfile が設定しています。通常の `pnpm build && pnpm start` は標準の出力を使います |

## アプリ内の設定

設定 → 組織（管理者のみ）:

| 設定 | 既定値 | 効果 |
|---|---|---|
| 組織・拠点名 | `GembaLoop`（初回セットアップで設定） | ヘッダー、ログイン画面、掲示モードに表示されます |
| タイムゾーン（IANA 名） | `Asia/Tokyo` | 「今日」の境界、期限、期限超過の判定に使います |
| 既定の言語 | 日本語 | 各自が言語を選ぶまで使われます |
| 定休の曜日 | 土曜・日曜 | 定期作業はこれらの日を休業日として扱います。日ごとの例外は「予定・当番表」で設定します |
| 確認者を分離する | ON | 是正・改善の担当者本人は完了確認できません。リーダーまたは管理者が確認します |
| 利用登録を受け付ける | OFF | ログイン画面に「利用登録」を表示します。新しいアカウントは管理者が承認するまで承認待ちのままです |
| 掲示モードで担当者名を表示する | OFF | 有効にしない限り、掲示用の画面に氏名は表示されません |

同じ画面に、このインストールの instance id の表示と再発行の操作があります。再発行が必要な場面は[バックアップと復元](../operations/backup-restore.ja.md#instance-id)を参照してください。

言語、テーマ（システム / ダーク / ライト）、パスワードは個人ごとの設定で、右上のアカウントメニューから変更します。

## 値を変更したときの影響

| 変更 | 影響 |
|---|---|
| `GL_SECRET_KEY` | セッションは有効なままです（キーに依存しません）。開いているブラウザのタブは、新しい CSRF トークンを自動で取得します。保存済みの Inventory Hub トークンは復号できなくなり、管理者が「設定 → 連携」でトークンを入力し直すまで、連携は「未接続」として扱われます（接続テストには、保存済みトークンを復号できない旨が表示されます）。日常の記録には影響しません |
| `GL_PUBLIC_ORIGIN` | 印刷済みの QR ラベルには古いオリジンが入っているため、刷り直しが必要です。ホスト名が変わると、ブラウザは古いセッション Cookie を新しいホストへ送らないため、再ログインが必要になります |
| `GL_BLOB_STORE` | 既存の写真はファイルとデータベースの間で移動されないため、表示できなくなります。写真をアップロードする前に決めてください。あとから切り替える場合は、先にバックアップをダウンロードし、切り替え後に復元します |
| `GL_INTEGRATION_ORIGINS`（オリジンを削除） | 保存済みの接続は取得できなくなります。キャッシュ済みのデータは最大 24 時間「古い情報」として表示され、その後は表示されません。オリジンを再びリストに入れるまで接続テストは失敗します |

## 関連ドキュメント

- [導入ガイド](install.ja.md)
- [セキュリティモデル](../architecture/security.ja.md)
- [障害対応](../operations/troubleshooting.ja.md)
