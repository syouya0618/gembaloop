# 導入ガイド

[English](install.md)

このガイドは、実際に自己ホストで運用するための導入手順です。まず製品を見てみたいだけの場合は、[5 分デモ](demo-5min.ja.md)を参照してください。

> **状況（2026-12-07 時点）。** アプリは、組み込みデータベース（PGlite）上のテストと、本番ビルドに対するブラウザ操作の E2E フローで確認しています。Docker Compose の構成と実際の PostgreSQL サーバーは、このバージョンを作成したマシンでは**実行していません**。運用に使う前に、ご自身のマシンで `pnpm smoke:compose`（[導入の確認](#導入の確認)を参照）を実行してください。

## 必要なもの

| | 要件 |
|---|---|
| 推奨 | Docker と Compose プラグイン |
| Docker を使わない場合 | Node.js 22.12 以上、pnpm（Corepack 経由）、PostgreSQL 15 以上 |
| ホスト | 上記を動かせる常時稼働の PC、小型 PC、NAS。アプリとデータベースのために空きメモリを 1 GB 程度見込んでください |
| 利用端末 | iPad、Android、iPhone、PC の最新のブラウザ |
| 不要なもの | 有料サービス、クラウドのアカウント、メール送信サービス、外部 AI |

## Docker Compose での導入

[`docker-compose.yml`](../../docker-compose.yml) の構成は、`app` と `db`（PostgreSQL 17）の 2 つのサービスと、2 つの名前付きボリューム `db-data`（データベース）、`app-data`（アップロードした写真。`/data` にマウント）を起動します。

1. ソースコードを取得し、そのディレクトリに移動します。

2. 設定ファイルを作成します。

   ```sh
   cp docker/env.example .env
   ```

3. 秘密情報を 3 つ生成し、`.env` の `GL_DB_OWNER_PASSWORD`、`GL_DB_APP_PASSWORD`、`GL_SECRET_KEY` に設定します。次のコマンドを値ごとに 1 回ずつ、計 3 回実行してください。

   ```sh
   openssl rand -hex 32
   ```

   `.env` は決してコミットしないでください。すべての変数は[設定](configuration.ja.md)で説明しています。

4. ビルドして起動します。

   ```sh
   docker compose up -d --build
   ```

   初回起動時に、データベースのコンテナーが権限を絞ったロールを作成し（[`docker/initdb/01-roles.sh`](../../docker/initdb/01-roles.sh)）、アプリがマイグレーションを適用します。

5. アプリのログから初回セットアップコードを読み取ります。

   ```sh
   docker compose logs app | grep "setup code"
   ```

   `[gemba-loop] First-run setup code: XXXX-XXXX-XXXX` のような行が出ます。サーバーは最初のリクエストを受けたときに準備を行うため（コンテナーのヘルスチェックがリクエストを送ります）、行が出るまで 1 分ほどかかることがあります。`.env` に `GL_SETUP_CODE` を設定した場合は、その値がコードになり、ログには何も出力されません。行が出ず、下のヘルスチェックが `unavailable` を返す場合は、[障害対応](../operations/troubleshooting.ja.md#導入と起動)を参照してください。

6. 同じマシンで `http://localhost:3000/setup` を開きます。セットアップコード、組織名、最初の管理者の名前・ログイン ID・パスワード（10 文字以上）を入力します。

7. 管理者としてログインした状態になります。続きは[管理者マニュアル](admin-manual.ja.md)を参照してください。

セットアップコードは 1 回だけ使えます。セットアップ完了後の `/setup` には、ログイン画面へのリンクだけが表示されます。

### 導入の確認

```sh
curl http://localhost:3000/api/v1/health
```

`{"status":"ok"}` が返れば、アプリはデータベースに接続できています。

手元のデータに触れずに新規導入を通しで確認するには、スモークテストを実行します。イメージをビルドし、ホストのポート 3999 に使い捨ての構成を起動して、初回セットアップの実行、未認証の API 呼び出しが拒否されること、アプリ用のデータベースロールが DDL を実行できないこと、再起動後もデータが残ることを確認し、最後に作成したものをすべて削除します。

```sh
pnpm smoke:compose
```

## ほかの端末からのアクセス（LAN）

Compose ファイルはアプリを `127.0.0.1` にだけ公開します。前段にリバースプロキシを置くまで、同じネットワーク上のタブレットやスマートフォンからは接続できません。

1. 自分で管理する TLS 終端のリバースプロキシ（Caddy、nginx、NAS 内蔵のリバースプロキシなど）を用意し、`http://127.0.0.1:3000` へ転送します。
2. 端末から名前解決できるホスト名と、端末が信頼する証明書を設定します。
3. `.env` の `GL_PUBLIC_ORIGIN` を、利用者が入力する https の URL にします。例: `https://gemba.example.internal`
4. `GL_TRUST_PROXY=1` を設定します。これにより、レート制限が全体で 1 つではなく、クライアントのアドレスごとに数えられます。設定するのは、すべてのリクエストが自分のプロキシを通る場合**だけ**にしてください。そうでないと、クライアントが転送ヘッダーを偽装できます。
5. 再起動します: `docker compose up -d`

TLS が重要な理由:

- `GL_PUBLIC_ORIGIN` が `https://` で始まる場合、セッション Cookie と掲示モードの Cookie に `Secure` が付きます。
- ブラウザがカメラの利用、Service Worker、アプリのインストールを許可するのは、安全なオリジン（https または `localhost`）だけです。TLS がないと、ほかの端末ではアプリ内カメラでの QR 読み取りや、ホーム画面へのインストールができません。
- QR ラベルには `GL_PUBLIC_ORIGIN` が入ります。ラベルを印刷する前に、最終的な URL を設定してください。

[セキュリティモデル](../architecture/security.ja.md)を理解しないまま、アプリをインターネットへ直接公開しないでください。

## アップデート

マイグレーションは前進のみです。古いスキーマへ自動で戻す方法はありません。

1. バックアップを取ります（[バックアップと復元](../operations/backup-restore.ja.md)）。
2. 新しいソースコードを取得します（例: `git pull`）。
3. 再ビルドして再起動します。

   ```sh
   docker compose up -d --build
   ```

4. 未適用のマイグレーションは、起動時にオーナー接続で自動的に実行されます。`docker compose logs app` で `migrations applied` の行、またはエラーを確認してください。

古いバージョンに戻すには、手順 1 で取ったバックアップを、その古いバージョンのインストールへ復元します。

## 停止と削除

| コマンド | 効果 |
|---|---|
| `docker compose stop` | コンテナーを停止します。データは残ります |
| `docker compose down` | コンテナーを削除します。ボリューム `db-data` と `app-data` は残ります |
| `docker compose down -v` | コンテナーを削除し、**すべてのデータと写真を削除します** |

## Docker を使わない導入（既存の PC や NAS）

ホストですでに PostgreSQL が動いている場合や、コンテナーを動かせない場合の方法です。

1. Node.js 22.12 以上をインストールし、Corepack を有効にします（`corepack enable`）。固定されたバージョンの pnpm が使われます。

2. データベースとロールを作成します。PostgreSQL のスーパーユーザーで実行してください。

   ```sql
   create role gemba_owner login superuser password '<owner password>';
   create database gemba owner gemba_owner;
   create role gl_app nologin;
   create role gemba_app login password '<app password>' noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
   grant gl_app to gemba_app;
   revoke all on database gemba from public;
   grant connect on database gemba to gemba_app;
   ```

   オーナーロールは、スーパーユーザーであるか `BYPASSRLS` を持つ必要があります。そうでない場合、サーバーは起動を拒否します。理由は[データベース](../architecture/database.ja.md#ロールと権限)を参照してください。

3. 環境変数を設定します（シェル、サービスマネージャー、またはプロジェクトのディレクトリに置く `.env` ファイル）。

   ```sh
   DATABASE_URL=postgres://gemba_app:<app password>@localhost:5432/gemba
   MIGRATION_DATABASE_URL=postgres://gemba_owner:<owner password>@localhost:5432/gemba
   GL_SECRET_KEY=<output of openssl rand -hex 32>
   GL_PUBLIC_ORIGIN=http://localhost:3000
   GL_DATA_DIR=/var/lib/gemba-loop
   ```

   `GL_DATA_DIR` は、アプリを実行するユーザーが書き込める場所にし、どの Web サーバーからも配信されないようにしてください。

4. インストール、ビルド、起動を行います。

   ```sh
   pnpm install --frozen-lockfile
   pnpm build
   pnpm start
   ```

   `pnpm start` はポート 3000 で待ち受けます（Docker イメージは `GL_STANDALONE=1` を付けた別のビルドで、Next.js の standalone サーバーを実行します）。

5. プロセスの出力からセットアップコードを読み取り、Docker の手順と同じように `/setup` を開きます。

プロセスの常駐にはお使いの環境のサービスマネージャーを使い、LAN からのアクセスには同じように TLS のリバースプロキシを前段に置いてください。

Docker Compose を動かせる NAS では、Compose の構成を使ってください。その際、2 つのボリュームが NAS のバックアップ対象のストレージ上にあることを確認してください。

## サンプルデータでの評価

PostgreSQL なしで、合成データの入ったログイン後のアプリをローカルで確認する方法です。

```sh
pnpm install
pnpm build
GL_DB=pglite GL_SEED_SAMPLE=1 pnpm start -H 127.0.0.1
```

`./data/pglite` 以下の単一プロセス用の組み込みデータベースを使い、サンプルの拠点データを読み込みます。このモードでは `GL_SECRET_KEY` は不要で、固定の開発用キーが使われます。`GL_SEED_SAMPLE=1` を付けずに同じコマンドを実行すると、空の状態で起動し、セットアップコードが出力されます。サンプルのログイン ID は `admin@demo.invalid`、`leader@demo.invalid`、`tanaka@demo.invalid`（作業者）、`guest@demo.invalid`（閲覧者）で、パスワードはすべて `demo-password-1234` です。このパスワードは意図的に公開されています。この構成を実データに使ったり、ネットワークへ公開したりしないでください。`-H 127.0.0.1` を付けると、このコンピューターからしか接続できません。付けない場合、`next start` はすべてのネットワークインターフェース（`0.0.0.0`）で待ち受けます。

## 無料ホスティング枠について

GembaLoop は、自分で所有するマシンでの運用を想定しています。ホスティングサービスの無料枠は、検証済みの動作環境ではありません。試す場合は、先に次の制約を確認してください。

| 必要なもの | 理由 | 満たさない場合に起きること |
|---|---|---|
| 常時稼働する Node.js プロセス | 予定と日次の通知は、プロセス内のタイマー（起動時と約 10 分ごと）が作成します | アイドル時にインスタンスを凍結・停止するサービスでは、凍結中はタイマーが動きません。作業予定や通知は次回の起動後にようやく作成されます |
| PostgreSQL 15 以上と、スーパーユーザーまたは `BYPASSRLS` を持つオーナーロール | スキーマは行レベルセキュリティを強制し、オーナーとして実行される `SECURITY DEFINER` の補助関数に依存しています | サーバーは起動時にマイグレーション用のロールを確認し、どちらでもなければ起動を拒否します。そのようなロールを提供しないマネージドデータベースは使えません |
| 写真用の永続ディスク | 写真は `GL_DATA_DIR/blobs` 以下のファイルです | 一時的なディスクでは、再起動やデプロイのたびに写真が消えます。`GL_BLOB_STORE=db` を設定すると、代わりにデータベースへ保存します |
| 10 MB までのリクエストボディ（写真）。バックアップの復元ではさらに大きなサイズ | アップロードはアプリを経由します | ボディの上限が小さいサービスでは、写真やバックアップが拒否されます |

いずれもホスティングサービス上では検証していません。GembaLoop の公開デプロイは存在しません。

## 関連ドキュメント

- [設定](configuration.ja.md)
- [バックアップと復元](../operations/backup-restore.ja.md)
- [障害対応](../operations/troubleshooting.ja.md)
- [セキュリティモデル](../architecture/security.ja.md)
