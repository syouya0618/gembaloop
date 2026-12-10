# アーキテクチャ概要

[English](overview.md)

GembaLoop は、PostgreSQL を使う 1 つの Next.js アプリケーションです。最も特徴的な設計判断は、**業務上の動作をすべて実行環境に依存しないコア**に置き、それをサーバーでも、デモではブラウザの中でも、同じコードのまま動かしていることです。

## 全体像

```mermaid
flowchart LR
  subgraph Browser
    Screens["Screens<br/>src/client/screens"]
    Port{{"Port interface<br/>src/client/port.ts"}}
    HttpPort["HttpPort"]
    DemoPort["DemoPort"]
    PGliteB[("PGlite in IndexedDB")]
    Screens --> Port
    Port --> HttpPort
    Port --> DemoPort
  end
  subgraph Server["Server (Next.js)"]
    Route["POST /api/v1/ops/{name}<br/>session · CSRF · rate limit"]
    PG[("PostgreSQL<br/>role gl_app · RLS")]
    Files[("Private photo volume")]
  end
  subgraph Core["src/core (shared, runtime-neutral)"]
    RunOp["runOp<br/>roles · Zod · transaction · audit"]
    Ops["Operations<br/>src/core/ops"]
    Rules["Domain rules<br/>src/core/domain"]
    RunOp --> Ops --> Rules
  end
  HttpPort -->|HTTPS| Route --> RunOp
  DemoPort --> RunOp
  Ops -->|"/app"| PG
  Ops -->|"/app"| Files
  Ops -->|"/demo"| PGliteB
```

`/app` と `/demo` は同じ画面を描画します。違いは、その下にある `Port` の実装だけです。

## レイヤー

| レイヤー | ディレクトリ | 役割 | import してよいもの |
|---|---|---|---|
| ドメインルール | `src/core/domain` | 純粋関数。日付、周期とローテーション、是正・改善の状態遷移、チェックリストの評価、CSV の安全化、区画の状態 | 実行環境に依存するものは不可 |
| オペレーション | `src/core/ops` | すべての業務上の操作。ロール、入力スキーマ、SQL、監査、通知 | ドメイン、`Db` と `Env` のポート |
| スキーマ | `src/core/schema` | マイグレーション。テーブル、GRANT、RLS ポリシー、トリガー | — |
| 共有の基盤 | `src/core/*.ts` | データベースのポート、暗号の補助関数、バックアップと復元、シードデータ、契約のスキーマ、実行環境に依存しないアダプター | — |
| サーバー | `src/server`、`src/app/api`、`src/proxy.ts` | 設定、PostgreSQL のアダプター、認証、セッション、CSRF、レート制限、ファイル保存、画像処理、防御付きの外向き通信、セキュリティヘッダー | コア、Node.js、`pg`、`sharp` |
| クライアント | `src/client` | 画面、外枠、UI 部品、2 つのポート、オフライン用の保留キュー | コア（型と純粋なルール）、React |
| ページ | `src/app` | クライアントをマウントする、またはサーバーを呼び出すだけの薄い Next.js のエントリーポイント | クライアント、サーバー |

`src/core` は、実行環境に依存しない状態を保たなければなりません。`node:*`、`pg`、`sharp`、`next/*`、`react`、`@/server/*`、`@/client/*` を import すると、ESLint のルールと単体テストが失敗します。

## ポート

コアが実行環境に直接触れることはありません。2 つの小さなインターフェースが、その間を切り離しています。

**`Db`**（[`src/core/db.ts`](../../src/core/db.ts)）— 「この関数を、この RLS コンテキストのトランザクションで実行する」。

| 実装 | 使う場所 |
|---|---|
| `createPgDb`（node-postgres） | PostgreSQL を使うサーバー |
| `createPgliteDb`（PGlite） | ブラウザ内デモ、自動テスト、サーバーの評価用モード（`GL_DB=pglite`） |

**`Env`**（[`src/core/ops/kit.ts`](../../src/core/ops/kit.ts)）— オペレーションが必要とする、それ以外のすべて。

| ポート | サーバー | デモ | テスト |
|---|---|---|---|
| `blobs`（写真の実体） | `GL_DATA_DIR/blobs` 以下のファイル、または `gl.blobs` テーブル | `gl.blobs` テーブル | `gl.blobs` テーブル |
| `images`（検証と再エンコード） | `sharp` | Canvas | 形式の確認のみ |
| `fetcher`（Inventory Hub） | 防御付きの HTTPS クライアント | フィクスチャの再生 | フィクスチャの再生、またはスタブ |
| `secrets`（トークンの暗号化） | `GL_SECRET_KEY` から作る鍵 | 公開されている固定のデモ用鍵 | 固定のテスト用鍵 |
| `allowedOrigins`、`publicOrigin` | 設定から | フィクスチャのオリジン、ページのオリジン | テスト用の値 |

## リクエストの流れ

1. ブラウザが、セッション Cookie と CSRF ヘッダーを付けて `POST /api/v1/ops/{name}` を呼び出します。
2. ルートは、オペレーションが存在することを確認し、セッションを解決し、オリジンと CSRF トークンを検証して、ユーザーごとのレート制限を適用します（[`src/server/http.ts`](../../src/server/http.ts)）。
3. `runOp` が、呼び出し元のロールが許可されていることを確認し、ボディをオペレーションの厳格な Zod スキーマで検証します（[`src/core/ops/index.ts`](../../src/core/ops/index.ts)）。
4. データベースのトランザクションが、ロール `gl_app` で、呼び出し元の ID とロールをトランザクション内の設定として持った状態で始まります。以後のすべての文に、行レベルセキュリティが適用されます。
5. ハンドラーが実行されます。更新では楽観的排他制御の `version` を、作成では `clientRequestId` を確認します。
6. 更新系の場合は、同じトランザクションで監査ログを書き込みます。
7. トランザクションをコミットし、結果を `{"data": …}` として返します。失敗はすべて `{"error": {code, message, detail, requestId}}` になります。

`/demo` には、手順 1 と 2 がありません。`DemoPort` が、選択中のペルソナで `runOp` を直接呼び出します。手順 3〜7 は、ブラウザ内データベースに対して同じコードが動きます。

## cron を使わないスケジューリング

定期作業は「実体化」されます。サーバーが、42 日先までの作業（occurrence）と、その日のアプリ内通知を挿入します。この処理（reconciliation）は冪等で、足りない分を追加するだけです。サーバーのプロセス内で、起動時と約 10 分ごとに実行されます（[`src/server/runtime.ts`](../../src/server/runtime.ts)）。リーダーは `schedule.reconcile` オペレーションで実行することもできます。外部のスケジューラーは使いません。同じ処理の中で、期限切れのセッション、古い一度きりのトークン、古いレート制限のカウンターも削除します。

サーバーは、最初に受けたリクエストをきっかけに準備を行います。最初の reconciliation もそのときに実行されます。

## オフライン時の動作

オフライン同期はありません。サーバーから応答がないとき、冪等な 3 つのオペレーションだけが端末側の保留キューで待機でき、それ以外にはすべてサーバーが必要です。Service Worker がキャッシュするのは、静的ファイルと、データを含まないアプリの外枠だけです。[ADR 0006](../adr/0006-offline-outbox-not-sync.md) を参照してください。

## 技術要素

| 分野 | 採用しているもの |
|---|---|
| フレームワーク | Next.js 16（App Router）、React 19、Docker 向けの standalone 出力 |
| 言語 | TypeScript（strict、`noUncheckedIndexedAccess` あり） |
| スタイル | Tailwind CSS 4 と少数のコンポーネント用クラス。システムフォント |
| データベース | `pg` 経由の PostgreSQL。デモ・テスト・評価には PGlite（PostgreSQL を WebAssembly にコンパイルしたもの） |
| 入力検証 | Zod 4 |
| 画像、QR | `sharp`、`qrcode` |
| テスト | Vitest、Playwright |

ORM、UI コンポーネントライブラリ、状態管理ライブラリ、i18n フレームワークは使っていません。本番用の依存パッケージとそのライセンスは、[`THIRD_PARTY_LICENSES.md`](../../THIRD_PARTY_LICENSES.md) に一覧があります。

## テストと検査

| コマンド | 対象 |
|---|---|
| `pnpm typecheck`、`pnpm lint` | 型、およびコアの import 境界を含む lint ルール |
| `pnpm test` | 単体テスト（ドメインルール、ガード、生成される API 定義）、行レベルセキュリティを含むオペレーションの結合テスト、Open Factory Link の契約テスト。プロセス内の PGlite データベースで実行します |
| `pnpm test:postgres:local` | 結合テストと契約テストを、ローカルのバイナリから一時ディレクトリに起動した実際の PostgreSQL で実行します。独立したクラスタを 2 つ起動し、バックアップのテストは 2 つ目のクラスタへ復元して、データ、カタログ上の権限（行レベルセキュリティの設定、ポリシー、権限付与、関数）、サンプルの各ユーザーから見える範囲を照合します |
| `pnpm test:e2e` | Playwright の `flows` プロジェクト。サンプルデータ構成の本番ビルドに対して 8 つのフローを実行します。サーバー API の一連の流れ、オフラインの保留キュー、Service Worker のキャッシュ内容とオフライン時の外枠、デモの一連の流れ、複数の画面サイズとテーマでのレイアウトとアクセシビリティの確認（axe-core、WCAG 2 A/AA、serious と critical の指摘）、測定値のある予定点検と設定画面からの実際のバックアップ・復元、空の 2 つ目のインストールへのバックアップの復元、応答時間の計測です。サーバーを 2 つ起動します（2 つ目は空です）。先に `pnpm build` を実行します |
| `pnpm test:visual` | Playwright の `visual` プロジェクト。デモの 4 画面を両方のテーマでピクセル比較します。基準画像はまだコミットされていません。比較を継続して実行するマシンまたは CI イメージ上で、`--update-snapshots` を付けて作成してください |
| `pnpm smoke:compose` | Docker Compose での新規導入を、ビルドから再起動まで確認します |
| `pnpm check:secrets`、`pnpm check:docs`、`pnpm check:licenses` | 秘密情報の検査、ドキュメントのリンクと言語の対、ライセンスの許可リスト |
| `pnpm verify` | 型チェック、lint、テスト、3 つの検査、本番ビルド |
| `pnpm manifest` | 公開されるファイル（ツリーから `.gitignore` の対象を除いたもの）を、サイズと SHA-256 付きで一覧にします。最初のコミットの前でも使えます |

**このバージョンの検証状況（2026-12-07、作成に使ったマシン。Vitest は 2026-12-08 にも実行）。**

| 検査 | 結果 |
|---|---|
| PGlite 上の Vitest | 13 ファイル・118 テストが成功（2026-12-08）。ほかに 2 テストは 2 つのトランザクションを実際に重ねるもので、PostgreSQL でだけ実行されます |
| 公開されるファイルだけの複製（`pnpm manifest`、2026-12-07 時点で 255 ファイル） | ロックファイルから依存関係をインストールし、その複製の中で型チェック、lint、当日の 108 テスト、3 つの検査、本番ビルドが成功しました。README の手順で起動すると初回セットアップが表示され、デモのフローも成功しました。つまり、アプリに必要なものが `.gitignore` で隠れていることはありません |
| 写真のレスポンス | ルートハンドラーを実際のセッションで試験しています。画像は `private, no-store`、他チームの区画の写真と削除後は `404`、セッションなしは `401` で、拒否のレスポンスはすべて `no-store` です。ブラウザでの実行では、直前に表示した写真が削除直後に `404` になり、ブラウザにキャッシュされた写しはありませんでした |
| 8 つの E2E フロー（Playwright のブラウザドライバー経由で、サンプルデータ構成の本番ビルド（メモリ上の PGlite）に対して実行） | 成功。サーバー API の流れ 42 項目、オフライン 11 項目、Service Worker のキャッシュとオフライン時の外枠 13 項目、デモの流れ 17 項目、レイアウトとアクセシビリティの確認 216 項目（27 画面 × 2 テーマ × 4 項目）、予定点検と実際の復元 18 項目、空のインストールへの復元 19 項目、応答時間の計測は基準内 |
| バックアップと復元 | 往復の確認は PGlite 上のみです。結合テスト（別のデータベースへ復元し、データ、カタログ上の権限、ユーザーごとの見える範囲を照合）、復元フローでの設定画面からの復元（バックアップ後に削除した写真が再び配信されること）、そしてバックアップの手引きどおりの 2 つのインストール間の復元で確認しました。最後のものは、一方でダウンロードし、空のもう一方で初回セットアップと復元を行い、保存済み（再エンコード後）の写真のバイト列を SHA-256 で照合し、他チームのユーザーが拒否されることを確かめます。既定のファイル保存（`GL_DATA_DIR/blobs`。ディスク上のファイルも照合）と、`GL_BLOB_STORE=db` の両方で、別々に実行しました。**PostgreSQL では未実行**です。2 つ目のクラスタへの復元は `pnpm test:postgres:local` と CI のジョブに含まれています |
| Service Worker | 認証付きの写真を、Service Worker が制御するページで表示した後、キャッシュにあったのは静的ファイルと `/app` の外枠だけで、`/api/` の項目はありませんでした。オフラインでの再読み込みには Service Worker のキャッシュが応答し、アプリはサーバーに接続できないことを表示して、記録は何も表示しませんでした。点検の下書きは、再接続後に再び表示されました |
| デモの通信の分離 | フローをブラウザで実行した際、すべてのリクエストはローカルのサーバー宛てでした。デモはサーバー API を呼ばず、他のホストにも接続しませんでした。別のオリジンへ意図的に送ったリクエストは、ページの `connect-src 'self'` ポリシーが遮断しました |
| Playwright CLI（`pnpm test:e2e`、`pnpm test:visual`） | **未実行** |
| 実際の PostgreSQL（`pnpm test:postgres:local`） | **未実行** |
| Docker Compose（`pnpm smoke:compose`） | **未実行** |

未実行の 3 つは、運用に使う前に、通常のマシンまたは CI（[`.github/workflows/ci.yml.reference`](../../.github/workflows/ci.yml.reference)）で実行する必要があります。計測した時間とその計測方法は、[性能](../operations/performance.ja.md)にあります。

## 設計判断

| 記録 | 判断 |
|---|---|
| [ADR 0001](../adr/0001-shared-ops-registry-and-demo-parity.md) | サーバーとデモで共有する 1 つのオペレーションレジストリ |
| [ADR 0002](../adr/0002-postgres-rls-and-roles.md) | 権限を絞ったアプリ用ロールと行レベルセキュリティ |
| [ADR 0003](../adr/0003-inline-bilingual-strings.md) | 2 言語を並べて書く文言 |
| [ADR 0004](../adr/0004-auth-sessions-csrf.md) | アプリ内蔵のアカウント、データベースのセッション、二重の CSRF 対策 |
| [ADR 0005](../adr/0005-open-factory-link-integration.md) | 共有契約による読み取り専用の連携 |
| [ADR 0006](../adr/0006-offline-outbox-not-sync.md) | オフライン同期ではなく、小さな保留キュー |
| [ADR 0007](../adr/0007-photos-private-storage.md) | 写真は再エンコードして非公開で保存 |
| [ADR 0008](../adr/0008-v2-ai-iot-adapters.md) | AI と IoT は任意の V2 アダプター（設計のみ） |

## 関連ドキュメント

- [データベース](database.ja.md)
- [HTTP API](api.ja.md)
- [セキュリティモデル](security.ja.md)
- [性能](../operations/performance.ja.md)
- [デザイン](../design/README.md)
- [カスタマイズ](../guide/customization.ja.md)
