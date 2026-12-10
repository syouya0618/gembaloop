# GembaLoop

[English](README.md)

**5S、日次作業、点検、是正、改善を循環させる、自己ホスト型のツールです。小さな工場、倉庫、店舗、工房を対象としています。**

GembaLoop は、「気づく → 直す → 確認する → 定着させる」のサイクルを 1 か所にまとめます。公平な当番表付きの定期作業、NG を是正・改善につなげるチェックリスト、確認まで進めるためのボード、区画ごとの状態が分かるフロアマップ、定着しているかを確かめるレポートを備えています。すでにお持ちの PC や NAS で動かせます。有料サービス、クラウドのアカウント、外部の AI は必要ありません。

> 「GembaLoop」は**仮称**です。名称と商標に関する確認は済んでいません。

## 状況

バージョン 0.1.0（未リリース）。以下は、2026-12-08 時点の、このバージョンを作成したマシンでの状況です。

- **実装済みで、PGlite 上でテスト済みです。** 下記の V1 機能はすべて実装されています。単体・結合・契約の計 118 テストが、PostgreSQL をプロセス内で動かせるようにした PGlite 上で成功しています。ほかに 2 テストは、実際の PostgreSQL サーバーでだけ実行されます。
- **E2E フローをブラウザで実行し、成功しています（2026-12-07）。** 8 つのフロー（サーバー API の一連の流れ、オフラインの保留キュー、Service Worker のキャッシュ内容とオフライン時の外枠、デモの一連の流れ、レイアウトとアクセシビリティの確認、予定点検と設定画面からの実際のバックアップ・復元、空の 2 つ目のインストールへのバックアップの復元、応答時間の計測）を、Playwright のブラウザドライバー経由で、サンプルデータ構成の本番ビルドに対して実行しました。2026-12-08 の連携の修正は画面のコードを変えておらず、その後は再実行していません。
- **検証の範囲。** R1 の隔離 Compose 試験は、新しいマシンでの初回依存取得、同梱の単体 Compose スモークコマンド、Playwright CLI の全項目を対象にしていません。上記のブラウザ試験は R1 の変更後に再実行していません。公開環境や実機端末での動作を保証するものではありません。
- **任意の Inventory Hub 連携は、対応する読み取りパネル付き OSS 版との組み合わせで両方向とも読み取り専用です。** Docker Compose、別々の PostgreSQL 17、ホスト名付き HTTPS で、GembaLoop の確定棚卸し読み取りと、Inventory Hub の場所別・共有改善タイトル／状態／期限の読み取りを確認しました。画面は別の架空フィクスチャで検証。旧 Inventory Hub OSS R4 に逆方向の機能はなく、どちらのアプリも相手を変更しません。[構成と検証の範囲](docs/integration/inventory-hub.ja.md)。
- **どこにもデプロイされていません。** 公開のデモサイトはありません。デモは手元で動かします。
- **セキュリティ。** 独立した読み取り専用のコードレビューを実施し、指摘事項は修正済みです。外部監査や侵入テストは実施していません。

詳細: [検証状況](docs/architecture/overview.ja.md#テストと検査)、[性能の計測結果](docs/operations/performance.ja.md)。

## スクリーンショット

実装済みのアプリを、合成のサンプルデータで撮影したものです。

| ホーム | 是正・改善のボード |
|---|---|
| ![ホーム（PC、ダークテーマ）](docs/screenshots/desktop-1440x900-dark-home.png) | ![是正・改善のボード（PC、ダークテーマ）](docs/screenshots/desktop-1440x900-dark-improvements.png) |

| チェックリスト | フロアマップ |
|---|---|
| ![チェックリスト（PC、ダークテーマ）](docs/screenshots/desktop-1440x900-dark-inspection.png) | ![フロアマップ（PC、ダークテーマ）](docs/screenshots/desktop-1440x900-dark-map.png) |

| ライトテーマ | スマートフォン |
|---|---|
| ![ホーム（PC、ライトテーマ）](docs/screenshots/desktop-1440x900-light-home.png) | <img src="docs/screenshots/phone-390x844-dark-home.png" alt="スマートフォンでのホーム（ダークテーマ）" width="240"> |

ほかの画面サイズと画面は [`docs/screenshots/`](docs/screenshots) にあります。

## 機能

| # | 分野 | V1 でできること |
|---|---|---|
| 1 | ホーム | 本日の完了率、未解決・期限超過の是正・改善、自分の担当、フロアマップ、最近の是正・改善。作業者には自分の作業を先に、リーダーには拠点全体も表示します。対象の作業がない場合の率は「対象なし」で、0% とは表示しません |
| 2 | 日次作業と当番 | 清掃や点検の作業を、毎日・毎週・毎月・N 日ごとの周期で設定。定休曜日と日ごとの例外、1 回あたり複数人の担当、公平なローテーション、履歴の残る振替と担当変更、保存前のプレビュー。過去の日は確定済みとして扱います |
| 3 | チェックリスト | 版管理・複製・アーカイブのできるテンプレート。OK / NG / 対象外、数値の基準値、採点。NG 時のコメントや写真の必須指定。点検の開始時に版を固定。下書き、提出、履歴の残る訂正。未入力を OK として扱うことはありません |
| 4 | 是正・改善 | 未着手 → 対応中 → 確認待ち → 完了。差し戻しと再開。担当者、期限、優先度、分類。元の点検へのリンク、Before / After の写真、すべての変更履歴、確認者の分離（任意）、再発の追跡。カンバン、一覧、詳細の各表示はキーボードでも操作できます |
| 5 | フロアマップ | 背景画像の有無にかかわらず、矩形や多角形で区画を描画。移動、変形、拡大縮小。区画の状態は、色だけでなく文字と記号でも表示します。QR ラベルを印刷できます |
| 6 | スケジュール | 当番表と日・週・月のカレンダー。絞り込み、公開、作業ごとの変更履歴。カレンダーには、未解決の是正・改善の期限も表示します |
| 7 | 写真・記録 | Before / After の比較、点検と作業の履歴、改善計画と振り返り |
| 8 | レポート | 期間・区画・チームごとの実施率、未実施、点検での NG、是正・改善の傾向。数式インジェクション対策済みの CSV と JSON の出力。PDF は、印刷用レイアウトとブラウザの印刷ダイアログで保存します |
| 9 | 掲示モード | 壁の画面に表示する閲覧専用のボード。コードでペアリングし、失効できます。既定では氏名と写真を表示しません。「ライブ」の表示は、データの実際の鮮度に基づきます |
| 10 | 設定 | 組織、ユーザーとチーム、区画、通知、言語とテーマ、dry-run 付きのバックアップと復元、連携、監査ログ、使い方 |
| 11 | Inventory Hub 連携 | 任意・読み取り専用。GembaLoop は場所別の確定棚卸し、対応する Inventory Hub OSS パネル版は共有改善のタイトル・状態・期限を表示。両アプリは単独でも使用でき、停止しても相手の日常業務を妨げません |
| 12 | AI 支援と IoT | **V1 にはありません。** 任意の V2 アダプターとして設計だけを行っています。[V2 ロードマップ](docs/roadmap-v2.ja.md)を参照してください |

このほか、日本語と英語、ダーク・ライト・システムのテーマ、iPad・Android・iPhone・PC へ Web アプリとしてインストールできること、アプリ内通知に対応しています。

### 意図的に行っていないこと

- **オフライン同期はありません。** サーバーに接続できないとき、3 つの操作（点検の下書き保存、作業の完了、是正・改善の登録）は端末で待機し、あとで送信されます。それ以外には接続が必要です。
- **プッシュ通知とメール送信はありません。** 通知はアプリ内のみです。招待リンクとパスワード再設定リンクは、管理者が本人に渡します。
- **サーバー側の PDF 生成機能はありません。** レポートは、ブラウザの印刷機能で PDF にします。
- **二要素認証とシングルサインオンはありません。**

## クイックスタート

### デモを試す（アカウント不要、約 5 分）

Node.js 22.12 以上と、Corepack の有効化が必要です。

```sh
pnpm install
pnpm build
GL_DB=pglite pnpm start -H 127.0.0.1
```

`http://localhost:3000/demo` を開きます。デモは、合成データを使ってアプリ全体をブラウザの中で動かします。サーバーへは何も送信しません。[5 分デモ](docs/guide/demo-5min.ja.md)に沿って試してください。

`GL_DB=pglite` を付けると、サーバーは組み込みデータベースで起動するため、最初に試す段階では PostgreSQL が不要です。`GL_SEED_SAMPLE=1` を追加すると、ログイン後のアプリでサンプルデータとサンプルログインを使えます。[導入ガイド](docs/guide/install.ja.md#サンプルデータでの評価)を参照してください。組み込みデータベースは評価専用です。実データには使わないでください。`-H 127.0.0.1` を付けると、評価用のサーバーにはこのコンピューターからしか接続できません。付けない場合、`next start` はすべてのネットワークインターフェース（`0.0.0.0`）で待ち受けます。

### 実際に運用する（Docker Compose）

```sh
cp docker/env.example .env
# `openssl rand -hex 32` で生成した値を 3 つ、.env に設定する
docker compose up -d --build
docker compose logs app | grep "setup code"
```

`http://localhost:3000/setup` を開き、セットアップコードを入力して最初の管理者を作成します。タブレットやスマートフォンからアクセスするための TLS の設定を含む手順の全体は、[導入ガイド](docs/guide/install.ja.md)にあります。

## 必要なもの

| | |
|---|---|
| サーバー | Docker と Compose、**または** Node.js 22.12 以上と PostgreSQL 15 以上 |
| ホスト | 常時稼働の PC、小型 PC、NAS。空きメモリは 1 GB 程度 |
| 利用端末 | iPad、Android、iPhone、PC の最新のブラウザ |
| ネットワーク | ホスト以外の端末でカメラの利用やアプリのインストールを行うには、https（自分で用意するリバースプロキシ経由）が必要です |

## ドキュメント

**ガイド**

| | English | 日本語 |
|---|---|---|
| 5 分デモ | [demo-5min.md](docs/guide/demo-5min.md) | [demo-5min.ja.md](docs/guide/demo-5min.ja.md) |
| 導入ガイド | [install.md](docs/guide/install.md) | [install.ja.md](docs/guide/install.ja.md) |
| 設定 | [configuration.md](docs/guide/configuration.md) | [configuration.ja.md](docs/guide/configuration.ja.md) |
| 管理者マニュアル | [admin-manual.md](docs/guide/admin-manual.md) | [admin-manual.ja.md](docs/guide/admin-manual.ja.md) |
| 作業者マニュアル | [worker-manual.md](docs/guide/worker-manual.md) | [worker-manual.ja.md](docs/guide/worker-manual.ja.md) |
| カスタマイズ（AI 向けプロンプト付き） | [customization.md](docs/guide/customization.md) | [customization.ja.md](docs/guide/customization.ja.md) |

**運用**

| | English | 日本語 |
|---|---|---|
| バックアップと復元 | [backup-restore.md](docs/operations/backup-restore.md) | [backup-restore.ja.md](docs/operations/backup-restore.ja.md) |
| 障害対応 | [troubleshooting.md](docs/operations/troubleshooting.md) | [troubleshooting.ja.md](docs/operations/troubleshooting.ja.md) |
| 性能 | [performance.md](docs/operations/performance.md) | [performance.ja.md](docs/operations/performance.ja.md) |
| Inventory Hub 連携 | [inventory-hub.md](docs/integration/inventory-hub.md) | [inventory-hub.ja.md](docs/integration/inventory-hub.ja.md) |

**アーキテクチャ**

| | English | 日本語 |
|---|---|---|
| 概要 | [overview.md](docs/architecture/overview.md) | [overview.ja.md](docs/architecture/overview.ja.md) |
| データベースと ER 図 | [database.md](docs/architecture/database.md) | [database.ja.md](docs/architecture/database.ja.md) |
| HTTP API | [api.md](docs/architecture/api.md) | [api.ja.md](docs/architecture/api.ja.md) |
| セキュリティモデル | [security.md](docs/architecture/security.md) | [security.ja.md](docs/architecture/security.ja.md) |
| V2 ロードマップ | [roadmap-v2.md](docs/roadmap-v2.md) | [roadmap-v2.ja.md](docs/roadmap-v2.ja.md) |

**リファレンス**

- [設計判断の記録（ADR）](docs/adr/README.md)
- [デザイン: トークン、画面、コンポーネント、状態](docs/design/README.md)
- [オペレーション一覧（自動生成）](docs/api/operations.json)
- [Open Factory Link v1 契約](contract/open-factory-link-v1.md)と、その [OpenAPI 定義（自動生成）](contract/openapi.open-factory-link.json)
- [変更履歴](CHANGELOG.md) · [コントリビューションガイド](CONTRIBUTING.md) · [AI コーディングエージェント向けのルール](AGENTS.md)

## セキュリティの概要

- アプリ内蔵のアカウント。パスワードは scrypt でハッシュ化し、セッションはデータベースに保存して `HttpOnly` Cookie で扱います。同一オリジンの確認と CSRF トークン、レート制限、ロックアウトを備えています。
- 4 つのロールと、チームに限定した区画。これらはアプリ**と** PostgreSQL の行レベルセキュリティの両方で強制されます。アプリは、DDL を実行できないロールで接続します。
- 写真は中身で形式を検証し、再エンコードして（EXIF と GPS 情報を除去）、非公開で保存し、認証付きのルートからのみ配信します。
- すべての変更は、追記専用の監査ログに記録されます。
- 連携の外向きリクエストは、サーバーの運用者が許可リストに入れたオリジンにだけ送られます。

詳細は[セキュリティモデル](docs/architecture/security.ja.md)を参照してください。脆弱性の報告方法は [SECURITY.md](SECURITY.md) にあります。

## 開発

```sh
pnpm install
pnpm dev          # 組み込みデータベースを使う開発サーバー
pnpm typecheck
pnpm lint
pnpm test         # 単体・結合・契約テスト（PGlite）
pnpm build
pnpm verify       # 上記すべてと、秘密情報・ドキュメント・ライセンスの検査
```

すべての動作は `src/core/ops` のオペレーションレジストリを通ります。これが、`/demo` を本番のアプリと同等に保つ仕組みです。コードを変更する前に、[CONTRIBUTING.md](CONTRIBUTING.md) と[アーキテクチャ概要](docs/architecture/overview.ja.md)を読んでください。

## ライセンス

[MIT](LICENSE) © 2026 GembaLoop contributors.

第三者のパッケージとそのライセンスは、[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) に一覧があります。
