# Inventory Hub — OSS Edition

情シスがいない中小企業・工房・倉庫の**棚卸し**を、iPad やスマホで数えて締めまで終わらせる、無料のオープンソース Web アプリです。

### ▶ [公開デモを開く][demo]（登録不要・ブラウザだけで動きます） · [English](README.md)

<picture>
  <source media="(max-width: 640px)" srcset="docs/images/readme/hero-phone-ja.webp">
  <img src="docs/images/readme/hero-ja.webp" alt="公開デモのダッシュボード（ダークテーマ、架空のデータ）。デモガイドが棚卸しの流れを 3 つの手順（スキャンして数量を入力、重複を確認、締めて確定・CSV 出力）で案内している。">
</picture>

デモは本物のアプリを、架空のデータでブラウザの中だけで動かすものです。
入力した内容はこのブラウザにだけ保存され、サーバーには送られません。
「最初からやり直す」でいつでもサンプルデータに戻せます。
表示言語（日本語・英語）はブラウザの設定に従い、「設定・導入」で切り替えられます。

## 使い方の流れ

<p>
  <img src="docs/images/readme/step1-scan-ja.webp" width="250" alt="1. スマホで開いた「棚卸し明細を編集」の画面。読み取った品番 B-0720（六角ボルト M8、場所 B-01）に数量 40 を入れたところ。「0にする」「+5」「+10」「+100」「未入力に戻す」のボタンと「未入力と数量ゼロは区別します」の注意書きがある。">
  <img src="docs/images/readme/step2-duplicates-ja.webp" width="250" alt="2. スマホの重複確認画面。品番 B-0720 の明細が 2 件（B-01 に 40 個、B-04 に 12 個、合計 52）並び、「確認候補」の印と「確認済みにする」ボタンがある。">
  <img src="docs/images/readme/step3-export-ja.webp" width="250" alt="3. スマホの棚卸し回画面。選択中の棚卸し回が「出力済み」になり、出力履歴に確定 12 行と CSV（Excel向け BOM付き）・CSV（BOMなし）・JSON のボタン、「確定出力を作成しました」の通知がある。">
</p>

1. **スキャンして数量を入力**：カメラか写真でバーコードを読み取る（手入力でも可）と、明細が開きます。
   数量を入れて保存します。「未入力」と「0」は別のものとして扱います。
2. **重複を確認**：同じ品番の明細が複数あれば、まとめて並べて表示します。
   場所違いか二重に数えたかを確かめて「確認済み」にします。自動で消したり合算したりはしません。
3. **締めて確定し、CSV を出力**：棚卸し回を締め、確定出力を作って Excel 向けの CSV をダウンロードします。
   確定した回は読み取り専用になり、何度ダウンロードしても同じ内容です。

デモでは、品目の CSV 取り込み（取り込む前に内容を確認）や、品目・区分・場所・単位の編集も試せます。

<details>
<summary>流れをアニメーションで見る（CSV 取込 → 棚卸し入力 → 差分・重複 → 確定・出力）</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/demo-flow-ja-static.svg">
  <img src="docs/images/demo-flow-ja.svg" width="720" alt="架空のデータによる操作デモのアニメーション：品目の CSV を取り込み、バーコードをスキャンして数量を入力し、差分と重複を確認してから、棚卸し回を締めて確定の CSV をダウンロードする。">
</picture>

_流れを文章で：(1) 品目の CSV をプレビューで確認してから取り込む、(2) スキャンか品番で明細を開いて数量を入れる
（「未入力」と「0」は別もの）、(3) まだ数えていない明細と重複を確認する、(4) 棚卸し回を締め、確定出力を作って CSV を
ダウンロードする。_

</details>

## デモと本体の違い

| 項目                                      | 公開デモ                               | 本体を導入した場合                         |
| ----------------------------------------- | -------------------------------------- | ------------------------------------------ |
| 始め方                                    | 上のリンクを開くだけ（アカウント不要） | PC・自社サーバー・クラウドに入れる（下記） |
| データ                                    | 架空のデータ。このブラウザにだけ保存   | 自分のデータ。自分のデータベースに保存     |
| 入力・重複確認・締め・CSV / JSON 出力     | すべて試せる                           | すべて使える                               |
| 品目の CSV 取り込み、品目・区分などの編集 | 試せる                                 | 使える                                     |
| 複数の人・端末で同時に入力                | ―（このブラウザの中だけ）              | 使える（他の端末の入力が数秒で反映）       |
| 初回セットアップとログイン、利用者・招待  | ―                                      | 使える                                     |
| 自分の表示名とパスワードの変更            | ―                                      | 使える                                     |
| 監査ログの改ざん検証、バックアップ        | ―                                      | 使える                                     |

デモでは、サーバーが必要な機能は一覧に名前だけ出し、実際の導入環境でだけ使えます。

## 自分のパソコンでデモを動かす（約5分）

公開デモと同じものを、手元でも動かせます。
公開デモは、同じデモを静的なファイルにして GitHub Pages に置いたもので、CI が通った `main` から公開されます。

必要なもの：[Node.js](https://nodejs.org/) 22.18 以上（LTS 版で可）と、
ターミナル（Mac は「ターミナル」、Windows は「PowerShell」）。

1. このリポジトリをダウンロード（緑の **Code** ボタン → **Download ZIP**、または `git clone`）し、そのフォルダでターミナルを開く。
2. 準備：`corepack enable` のあと `pnpm install`（`corepack` が見つからないときは `npm install -g pnpm`）
3. 起動：`pnpm build` のあと `pnpm start` を実行し、<http://localhost:3000/demo> を開く

アカウントもデータベースも不要です。
ダッシュボードの案内に沿って **スキャン → 数量 → 重複確認 → 締めて確定・CSV 出力** を最後まで試せます。

## 本体を導入する

> **状態：バージョン 0.1.0。公開しているのはブラウザだけで動くデモ（GitHub Pages）だけで、アプリ本体はどこにも配備していません。**
> push のたびに CI で、型検査・lint・単体と DB のテスト・実際の PostgreSQL 17 サーバーでの業務フロー・
> Docker Compose の起動・Chromium での E2E テストを実行しています。
> 確認済みのことと未確認のこと（実機の Safari など）は [docs/verification](docs/verification/README.md) にまとめています。

このリポジトリには配備ボタンがありません。公開デモはデータを各自のブラウザに置くもので、共有の導入環境ではありません。
自動で配備されることはないので、選んだ方法の手順に沿って進めてください。

### 1台の PC をサーバーにしてチームで使う（約15分）

`env.example` を `.env.local` という名前でコピーし（`DATABASE_URL=pglite:./data/inventory-hub` が設定済み）、
`pnpm build` と `pnpm start` を実行します。
<http://localhost:3000> を開き、ターミナルに表示されたセットアップコードを入力して管理者を作ります。
画面付きの詳しい手順：[docs/quickstart](docs/quickstart/README.md)

### 自社サーバーで Docker Compose（[詳しく](docs/deployment/self-hosting.md)）

1. サーバーに Docker（Compose 付き）を入れる。
2. `env.example` を `.env` という名前でコピーし、`POSTGRES_PASSWORD` と `RUNTIME_DB_PASSWORD` を設定する（長く、英字と数字だけ）。
3. GembaLoop と同じホストで動かすなら、起動前に `.env` に `APP_PORT=4000` を設定し、既定の 3000 番の競合を避ける。手順 5 は `http://localhost:4000` を開き、ホスト上の HTTPS プロキシを使う場合は `127.0.0.1:4000` に転送する。この設定でコンテナ内のポートや相手との安全な接続設定は変わらない。
4. `docker compose up -d --build` を実行する。
5. `docker compose logs app` でセットアップコードを確認する。Inventory Hub の管理者を作る URL は、サーバー上で単独なら `http://localhost:3000`、GembaLoop と同居なら `http://localhost:4000`。同居時の 3000 番は GembaLoop 用です。
6. Compose のポートはサーバー自身からだけ接続できます。他の端末からは HTTPS リバースプロキシ（例: Caddy）を使い、どちらのアプリポートも直接公開しないでください。離れた端末での初期設定には信頼できる HTTPS や SSH ローカルトンネルを利用してください。

### クラウドのホスト（[詳しく](docs/deployment/cloud.md)）

1. PostgreSQL のデータベースを作り、直接接続用の接続文字列を控える。
2. Node.js 22.18 以上が動くホストに `DATABASE_URL`、`PUBLIC_ORIGIN`、（ホストのプロキシ経由なら）`TRUST_PROXY=true` を設定する。
3. `pnpm install` と `pnpm build` でビルドし、`pnpm start` で起動する（`Dockerfile` も使えます）。
4. ホストのログに出るセットアップコードで管理者を作る。
5. 定期的なバックアップを設定する（[backup-restore.md](docs/deployment/backup-restore.md)）。

### 費用

ソフトウェアは無料です。かかるのは動かす場所の費用だけです。

| 動かす場所                                  | 月額の目安（2026-12-02 確認）                          |
| ------------------------------------------- | ------------------------------------------------------ |
| 手元の PC・NAS（組込みデータベース）        | 0 円（電気代のみ）                                     |
| 自社サーバーで Docker（PostgreSQL 込み）    | 0 円（機器・電気代）                                   |
| データベースの無料枠 + Node.js が動くホスト | 0 円〜。無料枠には休止・容量・商用利用の制限があります |

各サービスの条件と注意点：[docs/deployment](docs/deployment/README.md)、[cloud.md](docs/deployment/cloud.md)。
組込みデータベースは1台のサーバー・小規模チーム向けです。人数が多い場合や重要なデータは PostgreSQL を使ってください。
数量は整数で、1つの導入につき1つの組織です。

## できること

在庫管理や会計の ERP ではなく、棚卸しを確実に終わらせるための道具です。

- **棚卸し回**：入力受付中 → 締了済み → 出力済み（確定・読み取り専用）。出力前なら再開でき、削除しても復元できます。
- **速い入力**（iPad・スマホ）：品目の候補表示、± ボタン、連続入力。「未入力」と「0」を取り違えません。
- **バーコード**：カメラまたは写真から読み取り。いつでも手入力に切り替えられます。外部の OCR サービスは使いません。
- **複数人で同時に**：他の端末の入力が数秒で反映。同時に直したときは衝突を表示し、黙って上書きしません。連打しても二重登録になりません。
- **品目・区分・場所・単位** を画面で編集。**CSV 取り込み** は取り込む前に内容を確認できます（UTF-8 / Shift_JIS）。
- **出力**：確定時点の内容から CSV（Excel 向け）または JSON。何度ダウンロードしても同じ内容です。
- **権限**：管理者・作業者・閲覧者。サーバーとデータベースの両方で守ります。改ざんを検知できる **監査ログ**、**バックアップ**。
- 日本語／英語、ダーク／ライト、ホーム画面に追加（PWA）、アクセシビリティ（WCAG AA を自動確認）。

## データの管理

データは **あなたの** データベース（PC のフォルダ、またはあなたの PostgreSQL）にだけ保存されます。利用状況の送信や、
ブラウザから外部サービスへの通信はありません。バックアップは自分で保管するファイルです。

## ドキュメント

| 内容                                       |                                                                                        |
| ------------------------------------------ | -------------------------------------------------------------------------------------- |
| クイックスタート                           | [docs/quickstart](docs/quickstart/README.md)                                           |
| 使い方（画面付き）                         | [docs/user-guide](docs/user-guide/README.md)                                           |
| 導入・設定・費用                           | [docs/deployment](docs/deployment/README.md)、[設定](docs/deployment/configuration.md) |
| カスタマイズ（項目・配色・言語）           | [docs/customization](docs/customization/README.md)                                     |
| AI と一緒に改造する                        | [docs/ai-guide](docs/ai-guide/README.md)                                               |
| 構成・データベース・セキュリティ・設計判断 | [docs/architecture](docs/architecture/README.md)                                       |
| 困ったとき                                 | [docs/troubleshooting](docs/troubleshooting/README.md)                                 |
| 検証結果                                   | [docs/verification](docs/verification/README.md)                                       |

## 開発

```bash
pnpm typecheck && pnpm lint && pnpm test   # 単体テスト＋実際の PostgreSQL エンジン（PGlite）での DB テスト
pnpm test:e2e                              # Playwright の E2E テスト（ビルド込み）
pnpm verify                                # 全チェックをまとめて実行
```

[CONTRIBUTING.md](CONTRIBUTING.md) と [AGENTS.md](AGENTS.md) を参照してください。
README の画面写真の撮り方：[docs/images/readme](docs/images/readme/README.md)

## サポート・セキュリティ・ライセンス

- 質問・不具合：リポジトリの Issue。脆弱性の報告：[SECURITY.md](SECURITY.md)。
- ライセンス：**MIT**（[LICENSE](LICENSE)）。
  第三者コンポーネント：[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

[demo]: https://syouya0618.github.io/inventory-hub-oss/demo/

### 任意の Open Factory Link（両方向とも読み取り専用）

GembaLoop は Inventory Hub の確定棚卸しを読み、Inventory Hub は指定場所の共有改善タイトル・状態・期限だけを読みます。互いのデータは変更しません。逆方向は管理者が設定するまでは無効で、ブラウザデモには表示しません。[候補版の設定手順](docs/reverse-gemba-preview.md)。
