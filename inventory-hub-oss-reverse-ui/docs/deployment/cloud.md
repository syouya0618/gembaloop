# クラウドで共有する / Cloud

> **Status: prepared, NOT verified in production.** Nothing was deployed during V1 development. Facts about providers were
> checked on **2026-12-02** from the sources linked below; plans change — always read the current terms before deciding.
> 無料枠は永久・無制限ではありません。商用利用の可否・データの保存地域・休止条件を必ず確認してください。

## 構成

Inventory Hub は **常時動く Node.js サーバー** と **PostgreSQL** で動きます。

- データベース：マネージド PostgreSQL（例：Neon、Supabase の Postgres）。接続文字列を `DATABASE_URL` に設定。
- アプリ：Node.js 22.18+ を動かせるホスト（Render、Google Cloud Run、Fly.io、各種 VPS など）。
- 組込みDB（`pglite:`）は **永続ディスクがあるホスト専用** です。コンテナが使い捨てのホスト（Cloud Run 等）では使わないでください。

## データベースの候補（2026-12-02 確認）

| サービス                        | 無料枠の主な条件                                                                                    | 出典                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Supabase（Postgres として利用） | DB 500 MB/プロジェクト、**1週間の低アクティビティで一時停止**、無料プロジェクト2つ                  | [Pricing](https://supabase.com/pricing), [Database size](https://supabase.com/docs/guides/platform/database-size) |
| Neon                            | 1 GB/プロジェクト、100 CU 時間/月、5分無通信でスケールゼロ（再開は通常1秒未満）、上限到達で計算停止 | [Free plan limits](https://neon.com/faqs/free-plan-limits-and-quotas), [Pricing](https://neon.com/pricing)        |

棚卸しは年に数回という使い方が多いため、**Supabase 無料枠の休止**（再開操作が必要）に注意してください。

## アプリのホスト候補（2026-12-02 確認）

| ホスト                     | 注意点                                                                                                                                                          | 出典                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Render（Free）             | 15分アクセスがないと停止し、再開に約1分。月750時間まで                                                                                                          | [Free tier](https://render.com/blog/free-tier), [Docs](https://render.com/docs/your-first-deploy) |
| Google Cloud Run           | 月 2,000,000 リクエスト・180,000 vCPU 秒まで無料（リクエスト課金）。ディスクは使い捨て → 組込みDB不可                                                           | [Pricing](https://cloud.google.com/run/pricing)                                                   |
| Vercel Hobby               | **個人・非商用に限定**（利用規約）。企業の業務利用は Pro が必要                                                                                                 | [Terms](https://vercel.com/legal/terms)                                                           |
| Cloudflare Workers（Free） | 1リクエストあたり CPU 10 ms、Worker サイズ 3 MiB など。本アプリのサーバー（パスワードハッシュ、PostgreSQL ドライバ、WebAssembly DB）は収まらないため **非対応** | [Limits](https://developers.cloudflare.com/workers/platform/limits/)                              |

> Vercel Hobby を企業の商用利用向けに案内しません。業務利用は各社の有料プランか自社運用を検討してください。

## 手順（汎用）

1. PostgreSQL を作成し、**直接接続（session）** の接続文字列を控える（TLS 必須なら `?sslmode=require`）。
2. 可能なら [runtime role](configuration.md#runtime-role) を作成。
3. ホストで次を設定：`DATABASE_URL`（必須・秘密）、`MIGRATION_DATABASE_URL`（runtime role を使う場合）、`PUBLIC_ORIGIN=https://…`、`TRUST_PROXY=true`（ホストのプロキシ経由の場合）。
4. ビルド `pnpm install && pnpm build`、起動 `pnpm start`（ポートは `PORT` 環境変数または `-p`）。Docker が使えるホストなら `Dockerfile` をそのまま利用可能。
5. ホストのログに出るセットアップコードで管理者を作成。
6. バックアップ：管理画面からの完全バックアップ、またはプロバイダの自動バックアップ（有料プランが多い）を利用。

## 本番で確認すべきこと（未検証項目）

- 実際のホストでの起動・HTTPS・Cookie（Secure）・カメラ動作
- 接続数上限（`DB_POOL_MAX` を小さく）とスケールゼロ復帰時の初回応答時間
- 規約上の商用利用可否と、データの保存リージョン
