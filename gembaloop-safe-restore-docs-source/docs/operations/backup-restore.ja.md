# バックアップと復元

[English](backup-restore.md)

GembaLoop のバックアップ方法は 2 つあります。データ量で選んでください。

| 方法 | 使う場面 | 含まれるもの |
|---|---|---|
| **アプリ内バックアップ**（設定 → バックアップ） | 写真の合計が 300 MB 以下 | JSON ファイル 1 つ。すべての記録、設定、写真 |
| **`pg_dump` + 写真ボリュームのコピー** | 規模の大きい拠点、またはホスト側で定期バックアップを行う場合 | データベースのダンプと、`GL_DATA_DIR` 以下のファイル |

どちらの方法でも、一度も復元したことのないバックアップはバックアップとは言えません。必要になる前に、復元の練習をしておいてください。

## 守るべきデータ

| データ | 保存場所 |
|---|---|
| 記録、設定、ユーザー、監査ログ | PostgreSQL（Docker Compose では `db-data` ボリューム） |
| 写真 | `GL_DATA_DIR/blobs` 以下のファイル（`app-data` ボリューム）。`GL_BLOB_STORE=db` の場合は `gl.blobs` テーブル |
| 秘密情報 | `.env` ファイル。別途バックアップし、非公開で保管してください |

`GL_SECRET_KEY` はシークレット管理に保存します。復元後は自動再接続しません。Inventory Hub の読み取り鍵を入力し直し、接続先を確認してから GembaLoop の提供側鍵を再発行します。

## アプリ内バックアップ

バックアップと復元ができるのは管理者だけです。どちらの操作も監査ログに記録されます。

### バックアップのダウンロード

1. 「設定 → バックアップ」を開きます。
2. **「バックアップをダウンロード」**を押します。ブラウザが `gemba-loop-backup-YYYY-MM-DD.json` を保存します。

**このファイルは秘密情報として扱ってください。** すべての記録と写真に加えて、パスワードとペアリング済み端末のハッシュが含まれます。Open Factory Link の鍵は含めません。

ファイルに含まれないもの: ログインセッション、未使用の招待・再設定・ペアリング用コード、Inventory Hub のキャッシュ、レート制限のカウンター。

写真が 300 MB を超える場合、出力は中止され、代わりに `pg_dump` を使うよう案内するメッセージが表示されます。

### バックアップからの復元

復元は、**現在のデータをすべて**ファイルの内容で置き換えます。

1. 復元先のインストールで「設定 → バックアップ」を開きます。復元先は現行スキーマと旧スキーマ1・2のバックアップを受け入れます。旧ファイル内の連携鍵は破棄します。
2. **「バックアップファイルを選択」**を押し、JSON ファイルを選びます。
3. **「検証（dry-run）」**を押します。サーバーは、データベースのトランザクション内で復元を最後まで実行し、そのあと取り消します。データは変更されません。レポートには、バックアップの作成日時、instance id、テーブルごとの行数、写真ファイルの数が表示されます。記録から参照されている写真がファイルに含まれていない場合は、警告が表示されます。
4. レポートを確認します。想定どおりのバックアップであれば、`RESTORE` と入力して**「すべて置き換えて復元」**を押します。
5. 全員がログアウトされます。バックアップ作成時点で存在したアカウントでログインしてください。

次の場合、復元は拒否され、データは変更されません。

- ファイルが GembaLoop のバックアップではない、または現行版・旧スキーマ1・2以外の未対応バージョンで作成されている
- バックアップに組織の行がちょうど 1 行ない、または有効な管理者がいない
- データベースがいずれかの行を拒否した

補足:

- ペアリング済み端末は再び使える場合があります。Open Factory Link の鍵は、旧ファイルに含まれるものも現在の復元先で発行したものも、実復元後には使えません。dry-run では鍵を変更しません。接続先を確認してから各方向の鍵を再設定します。
- ファイル保存の場合、ディスク上にあってバックアップに含まれない写真ファイルは、そのまま残ります。
- 新しいマシンへ復元するには、同じバージョンをインストールし、仮の管理者で初回セットアップを済ませてから復元します。仮のアカウントは、バックアップのアカウントで置き換えられます。

## `pg_dump` と写真ボリューム

写真が 300 MB を超える拠点や、ホスト側でバックアップをスクリプト化する場合はこちらを使います。以下のコマンドは、[`docker-compose.yml`](../../docker-compose.yml) のサービス名（`db`、`app`）、データベース名（`gemba`）、オーナーロール（`gemba_owner`）を使っています。

> これらのコマンドは Compose ファイルをもとに記述したもので、このバージョンを作成した環境では実行できていません。ご自身のインストールで練習してから使ってください。

### バックアップ

```sh
# 1. データベース（カスタム形式）
docker compose exec -T db pg_dump -U gemba_owner -d gemba -Fc --exclude-table-data=gl.api_tokens --exclude-table-data=gl.connections --exclude-table-data=gl.remote_cache > gemba-db.dump

# 2. 写真（GL_BLOB_STORE=db の場合は不要）
docker compose exec -T app tar -C /data -cf - . > gemba-photos.tar
```

両者の内容が食い違わないよう、利用の少ない時間帯に両方を取得してください。取得したファイルと `.env` のコピーは、ホストとは別の場所に保管します。

### 復元

まず同じバージョンの使い捨て Compose 環境で手順を練習してください。復元先ではダンプ元が指定した SQL が実行されるため、信頼できるダンプだけを使用します。[PostgreSQL 17 の復元マニュアル](https://www.postgresql.org/docs/17/app-pgrestore.html) に記載の `--single-transaction` で、失敗時は復元全体をロールバックします。失敗を回避するためにこの保護を外したり、並列ジョブを指定したりしないでください。

停止時間を確保し、コンテナを起動・置換する自動処理を一時停止します。Docker ホスト上で対象プロジェクトのディレクトリ（`.env` と Compose ファイルがある場所）に移動し、シェルに `GL_RESTORE_CONTEXT`、`GL_RESTORE_PROJECT`、`GL_RESTORE_DUMP`、`GL_RESTORE_SHA256` を設定します。コンテキストとプロジェクト名は運用記録と照合し、SHA-256 は復元するダンプについて別に記録してあるまさにその値を使います。未確認のファイルから計算し直した値では照合になりません。処理中は既存のアプリと DB のコンテナ ID を固定し、チェックサムが一致したローカルコピーだけを使います。

写真をファイルで保存している場合は、このブロックを実行する前に、アプリを停止したまま、同じバックアップの写真を承認済みのオフライン手順で対象の `/data` ボリュームに復元してください。写真の復元のためにアプリを起動しないでください。`GL_BLOB_STORE=db` では別の写真アーカイブは不要です。

```sh
(
  set -eu
  : "${GL_RESTORE_CONTEXT:?Set the verified Docker context}"
  : "${GL_RESTORE_PROJECT:?Set the verified Compose project name}"
  : "${GL_RESTORE_DUMP:?Set the path to the trusted custom-format dump}"
  : "${GL_RESTORE_SHA256:?Set the independently recorded dump SHA-256}"

  root=$(pwd -P)
  umask 077
  staged=$(mktemp -d)
  trap 'rm -f -- "$staged/gemba.dump"; rmdir -- "$staged"' EXIT
  cp -- "$GL_RESTORE_DUMP" "$staged/gemba.dump"
  sum=$(shasum -a 256 "$staged/gemba.dump")
  [ "${sum%% *}" = "$GL_RESTORE_SHA256" ] || { echo 'STOP: dump checksum differs' >&2; exit 1; }

  dc() { docker --context "$GL_RESTORE_CONTEXT" compose --project-directory "$root" --project-name "$GL_RESTORE_PROJECT" --env-file "$root/.env" --file "$root/docker-compose.yml" "$@"; }
  dk() { docker --context "$GL_RESTORE_CONTEXT" "$@"; }

  app=$(dc ps --all --quiet app)
  db=$(dc ps --all --quiet db)
  single_id() {
    case "$1" in ''|*[!0-9a-f]*) return 1;; esac
    [ "${#1}" -ge 12 ] && [ "${#1}" -le 64 ]
  }
  single_id "$app" && single_id "$db" && [ "$app" != "$db" ] || { echo 'STOP: expected one app and one DB container' >&2; exit 1; }

  dk stop "$app" >/dev/null
  assert_stopped() {
    state=$(dk inspect --format '{{.State.Status}}' "$app") || return 1
    case "$state" in exited|created) return 0;; *) return 1;; esac
  }
  assert_stopped || { echo 'STOP: app is not confirmed stopped' >&2; exit 1; }

  dk exec -i "$db" pg_restore -U gemba_owner -d gemba \
    --single-transaction --exit-on-error --clean --if-exists < "$staged/gemba.dump" ||
    { echo 'STOP: restore failed; do not start the app' >&2; exit 1; }

  dk exec "$db" psql -X -v ON_ERROR_STOP=1 -U gemba_owner -d gemba -q -c \
    "begin; delete from gl.api_tokens; delete from gl.remote_cache; update gl.connections set token_enc=null, status='disconnected', last_ok_at=null, last_checked_at=null, last_error=null; commit;" ||
    { echo 'STOP: cleanup failed; do not start the app' >&2; exit 1; }

  result=$(dk exec "$db" psql -X -v ON_ERROR_STOP=1 -U gemba_owner -d gemba -At -c \
    "select (select count(*) from gl.api_tokens), (select count(*) from gl.remote_cache), (select count(*) from gl.connections where token_enc is not null or status is distinct from 'disconnected');") ||
    { echo 'STOP: cleanup read-back failed; do not start the app' >&2; exit 1; }
  [ "$result" = '0|0|0' ] || { echo 'STOP: integration state was not cleared; do not start the app' >&2; exit 1; }

  assert_stopped || { echo 'STOP: app state changed; investigate before starting' >&2; exit 1; }
  dk start "$app" >/dev/null
  echo 'OK: restore and cleanup verified; app started with the integration disconnected'
)
```

停止前の事前確認で失敗した場合、アプリの状態は変わりません。アプリを停止した後、復元・鍵の無効化・再読出し確認のいずれかに失敗した場合は、アプリを停止したまま原因を取り除き、同じ確認済みの対象とダンプでこのブロック全体をやり直します。起動だけを個別に実行したり、トランザクションなしで復元したりしないでください。想定外の起動が検出された場合、対象を確認して停止し、起動した原因を調べます。正常に起動した後はアプリの稼働を確認し、意図した接続先を別途確認してから再接続します。

データベースのロール `gl_app` と `gemba_app` はダンプに含まれません。新規の Compose 構成では、データベースのボリュームを最初に初期化するときに自動で作成されます。Docker を使わない場合は、[導入ガイド](../guide/install.ja.md#docker-を使わない導入既存の-pc-や-nas)の手順で先に作成してください。

アプリ内の復元と違い、データベースのダンプにはログインセッションも含まれるため、利用者はログインしたままになります。

## Instance id

すべてのインストールは、ランダムな `instanceId` を持ちます。接続した Inventory Hub は、これでインストールを区別します。

| 状況 | 行うこと |
|---|---|
| 同じインストールへ復元する、または旧マシンを置き換える新しいマシンへ移す | 復元された ID はそのまま使います。既存の参照は同じ ID を指しますが、連携はどちらの方向も自動復旧しません。Inventory Hub の読み取り鍵を再入力し、接続先を確認してから GembaLoop の読み取り鍵を再発行します。 |
| 複製: 復元したコピーを元のインストールと**並行して**動かす（テスト環境、別拠点） | コピー側で ID を再発行します。「設定 → 組織 → インストール識別子 → **ID を再発行**」を押し、`REGENERATE` と入力します |

再発行後、相手のシステムからは別のインストールに見えるため、再接続と対応付けの作り直しを明示的に行う必要があります。名前をもとに引き継がれるものはありません。

## 復元の練習

- 「設定 → バックアップ」の dry-run が最も手軽な確認です。実際の復元を実行してから取り消します。
- 通しで練習するには、隔離された 2 つ目の構成を起動し、そこへ復元します。専用のボリュームが作られるよう、Compose のプロジェクト名とポートを変えてください。例: `GL_PORT=3100 docker compose -p gemba-restore-test up -d --build`。終わったら `docker compose -p gemba-restore-test down -v` で削除します。

## 関連ドキュメント

- [導入ガイド](../guide/install.ja.md)
- [設定](../guide/configuration.ja.md)
- [障害対応](troubleshooting.ja.md)
- [データベース](../architecture/database.ja.md)
