# 導入方法の選び方 / Choosing a deployment

> **English summary.** Three ways to run Inventory Hub: (1) the **browser demo** (`/demo`, no data leaves the browser),
> (2) **one Node.js process with the embedded database** (`DATABASE_URL=pglite:./data/…`, simplest shared use for a small team
> on one PC/server), (3) **Docker Compose with PostgreSQL** or a **managed PostgreSQL** (recommended for important data).
> Nothing has been deployed to any hosting provider; cloud instructions are prepared but **not verified in production**.
> The Docker Compose stack is started by CI on every push (build, healthy containers, health check, restart). See [cloud.md](cloud.md), [self-hosting.md](self-hosting.md), [configuration.md](configuration.md),
> [backup-restore.md](backup-restore.md).

| 方式                                   | 向いている人                | 必要なもの                                    | データの保存先    | 検証状況（2026-12-03）                                                                                             |
| -------------------------------------- | --------------------------- | --------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| 体験モード（デモ）                     | まず触ってみたい            | ブラウザ                                      | そのブラウザだけ  | ローカルで検証済み。CI の E2E（Chromium）でも確認                                                                  |
| Node.js だけ（組込みDB）               | 1台のPC・小規模チームで共有 | Node.js 22.18+                                | `data/` フォルダ  | ローカルで検証済み（起動・再起動・永続化・バックアップ復元）                                                       |
| Docker Compose（PostgreSQL 17）        | 社内サーバー・NASで本格運用 | Docker                                        | Docker ボリューム | CI で起動まで確認（ビルド・healthy・health・再起動）。ボリュームの永続化・コンテナ内バックアップは **未検証**      |
| マネージド PostgreSQL + Node.js ホスト | 複数拠点・外から使う        | PostgreSQL の接続文字列、Node.js が動くホスト | クラウド          | **未検証**（どこにも配備していない）。PostgreSQL 17 サーバーでの業務フロー・権限を絞ったロールは CI のテストで確認 |

## 費用の目安（すべて「確認日時点」の目安。無料枠は永久・無制限ではありません）

| 構成                                 | 月額の目安                                                         | 注意                                               |
| ------------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------- |
| 社内PC・NAS + 組込みDB               | 0 円（電気代のみ。常時稼働 PC 10〜30W なら年 2,200〜7,900 円程度） | PC の故障・停電に備えたバックアップが必須          |
| Docker（社内サーバー）               | 0 円〜（機器・電気代）                                             | OS 更新・バックアップ・HTTPS 証明書の保守が必要    |
| Neon / Supabase 無料枠 + Node ホスト | 0 円〜                                                             | 無料枠の制限・休止条件あり（[cloud.md](cloud.md)） |
| 有料ホスト（小規模）                 | 数百円〜数千円                                                     | 商用利用条件・データ所在地を確認                   |

## 共通で必要なこと

1. **HTTPS**：スマホ・iPad のカメラは HTTPS（または `localhost`）でしか動きません。社内なら Caddy などのリバースプロキシで証明書を自動取得できます（[self-hosting.md](self-hosting.md#https)）。
2. **バックアップ**：週1回以上＋棚卸し前後に必ず取得し、別の場所へ保存（[backup-restore.md](backup-restore.md)）。
3. **秘密情報の管理**：`DATABASE_URL` やパスワード、バックアップファイルは他人に渡さない・リポジトリに入れない。

- [Standalone GitHub Pages demo and barcode notices](github-pages.md) / GitHub Pages デモとライセンス通知。
