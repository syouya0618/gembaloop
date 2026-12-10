# Docker Composeで始める

[English](QUICKSTART.en.md) · [README](../README.ja.md)

必要なもの：DockerとComposeが動くPC・NAS等、ターミナル、最新のブラウザ。最初はホスト自身で確認します。初回には公開コンテナイメージと依存関係の取得が必要です。

## GembaLoop

1. ダウンロードしたZIPを展開し、ターミナルでこの配布物のルートを開きます。
2. 下記の例で `.env` を作ります。既に `.env` がある場合は上書きせず、それを確認してください。

```sh
cd gembaloop-safe-restore-docs-source
cp -n docker/env.example .env
openssl rand -hex 32
openssl rand -hex 32
openssl rand -hex 32
```

3. 生成した異なる3値を `GL_DB_OWNER_PASSWORD`、`GL_DB_APP_PASSWORD`、`GL_SECRET_KEY` に1つずつ記入します。掲載・共有しないでください。
4. `docker compose up -d --build` を実行し、`docker compose logs app` からセットアップコードを取得。ホスト自身で <http://localhost:3000/setup> を開き、最初の管理者を作成します。
5. [詳細な導入手順](../gembaloop-safe-restore-docs-source/docs/guide/install.ja.md)を参照し、実データの前に架空データで点検→是正→完了を確認します。

## Inventory Hub OSS

1. この配布物のルートから `cd inventory-hub-oss-reverse-ui` を実行。新規なら `cp -n env.example .env`。
2. `openssl rand -hex 32` を2回実行し、別々の値を `POSTGRES_PASSWORD` と `RUNTIME_DB_PASSWORD` に設定します。
3. GembaLoopと同じホストなら、起動前に `APP_PORT=4000`。単独なら既定の3000のまま。
4. `docker compose up -d --build`、`docker compose logs app` の順に実行。ホスト自身で <http://localhost:4000>（単独なら <http://localhost:3000>）を開き、セットアップコードで管理者を作ります。
5. [画像付き導入手順](../inventory-hub-oss-reverse-ui/docs/quickstart/README.md)を参照し、架空の棚卸し回で数量0、未入力、重複確認、締め・CSVまで確認します。

## 併用・停止・復旧

- ホスト以外からはHTTPSリバースプロキシを使い、アプリやDBのポートを直接公開しません。両アプリで名前と認証情報を使い回さないでください。
- **同じホストのHTTPSリバースプロキシで併用する場合**：GembaLoop用のホスト名は `127.0.0.1:3000`、Inventory Hub用の別のホスト名は `127.0.0.1:4000` に転送します。Inventory Hubの個別導入ガイドにあるCaddy例の `3000` は単独用です。併用ではその転送先を `4000` に変えます。プロキシ自体を別コンテナで動かす場合は、そのコンテナのループバックではなく、専用Dockerネットワーク上の各サービスを転送先にします。
- まず両方のHTTPS名で、意図したアプリのログインまたは初期設定画面が開くことを確認します。両方起動しただけでは連携されません。連携する場合は [ホスト名付きHTTPSでの連携手順](../gembaloop-safe-restore-docs-source/docs/integration/inventory-hub.ja.md) に沿って設定し、架空データを使って正逆の読み取りを確認します。
- コンポーネント文書にあるpush時のCIは元リポジトリの記録です。この配布版には同じCIはなく、同梱の `.reference` は実行されません。ペア版で確認した範囲は [検証記録](VERIFICATION.md) を参照してください。
- 一時停止は該当アプリのフォルダで `docker compose stop`。再開は `docker compose start`。停止目的で `docker compose down -v` は使わないでください（データが消えます）。
- 本番投入前に復元先を分け、[GembaLoop](../gembaloop-safe-restore-docs-source/docs/operations/backup-restore.ja.md)と[Inventory Hub](../inventory-hub-oss-reverse-ui/docs/deployment/backup-restore.md)それぞれの手順で、復元できることを確認します。
