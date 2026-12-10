# 自分の環境で運用する / Self-hosting

> **English summary.** Option A: Node.js only with the embedded database (verified locally). Option B: Docker Compose with
> PostgreSQL 17 and a restricted runtime role (provided, not executed in the build environment — run the CI `docker` job
> or the steps below). Put HTTPS in front (Caddy example), schedule backups, keep the OS updated.

## A. Node.js だけで動かす（組込みデータベース）

前提：Node.js 22.18 以上（推奨 24 LTS）、pnpm（`corepack enable` で有効化）。

```bash
git clone <このリポジトリ> inventory-hub && cd inventory-hub
corepack enable
pnpm install
cp env.example .env.local          # Windows PowerShell: Copy-Item env.example .env.local
# .env.local の DATABASE_URL=pglite:./data/inventory-hub のままでOK
pnpm build
pnpm start                          # http://localhost:3000
```

1. 起動したターミナルに **セットアップコード**（例 `7KQ2M-X9D4P`）が表示されます。
2. ブラウザで `http://localhost:3000` を開き、コード・ワークスペース名・管理者のログインID/パスワードを入力。
3. 他の端末からは `http://<このPCのIPアドレス>:3000`。カメラを使うには HTTPS が必要です（下記）。

- データは `data/inventory-hub/` に保存されます。サーバー停止中に `pnpm db:backup` でバックアップできます（稼働中は画面の _設定 → データとバックアップ_）。
- 同じデータフォルダを2つのプロセスで開くことはできません（ロックで保護）。
- 自動起動：Windows はタスクスケジューラ、macOS は launchd、Linux は systemd で `pnpm start` を登録してください。

Docker Compose のアプリ用ポートは既定でホストの `127.0.0.1` のみに公開されます。別の端末からは、同じホストの HTTPS リバースプロキシ（転送先 `127.0.0.1:3000`）を使ってください。別の Docker コンテナに置くプロキシは、ループバックではなく専用の Docker ネットワークとサービス名を使います。組み込み DB の手順とは別の設定です。

The Compose app port is published only to the host’s loopback. Use an HTTPS reverse proxy for additional devices; a proxy running in a separate container needs a private Docker network and the service name, not the container’s loopback.

## B. Docker Compose（PostgreSQL 17）

```bash
cp env.example .env
# .env の POSTGRES_PASSWORD と RUNTIME_DB_PASSWORD を長いランダム値（英数字のみ）に変更:
#   openssl rand -hex 24
docker compose up -d --build
docker compose logs app            # 初回のセットアップコードを確認
```

- アプリは権限を絞ったロール `inventory_runtime` で接続し、マイグレーションだけ所有者で実行します。
- データは名前付きボリューム `db-data` に保存され、再起動・イメージ更新後も残ります。`docker compose down -v` は **データを消す** ので使わないでください。
- 更新：`git pull && docker compose up -d --build`（起動時に自動でマイグレーション）。
- バックアップ：[backup-restore.md](backup-restore.md)。

> 検証状況：CI（`.github/workflows/ci.yml` の `docker` ジョブ）が push のたびに、イメージのビルド・2 つのコンテナの起動（healthy）・`/api/v1/health`・初回セットアップの案内のログ・app の再起動を確認しています（初回の実行 2026-12-03 で成功）。ボリュームの永続化（`down` → `up`）、セットアップ画面での管理者作成、コンテナ内バックアップは CI では確かめておらず、それらを確かめる `pnpm smoke:compose` はまだ実行していません。初回は上記手順を試験環境で確認してください。

## HTTPS

カメラ・PWA のインストール・安全な Cookie のために HTTPS を使ってください。例：[Caddy](https://caddyserver.com/)（証明書を自動取得）

```
# Caddyfile
inventory.example.com {
    reverse_proxy 127.0.0.1:3000
}
```
`.env` に `PUBLIC_ORIGIN=https://inventory.example.com` と `TRUST_PROXY=true` を設定します。
社内だけで使う場合は、社内 DNS 名と社内 CA、または Tailscale などの VPN 機能の HTTPS 証明書を利用できます。

## 運用で必要なこと（情シスがいない場合のチェックリスト）

- 週1回と棚卸しの前後にバックアップ、別の場所（外付けディスク・別クラウド）へ保管。
- OS・Node.js・Docker のセキュリティ更新を月1回。アプリ更新前にもバックアップ。
- 停電対策：小型 UPS、または棚卸し中だけ起動する運用でも可。
- 電気代の目安：常時稼働の小型 PC（10〜30W）で年 2,200〜7,900 円程度（電力単価 25〜30 円/kWh 想定の概算）。
- 外部公開する場合はファイアウォールで 3000 番ポートを直接開けず、HTTPS のリバースプロキシ経由にする。
