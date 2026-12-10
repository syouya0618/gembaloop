# HTTP API

[English](api.md)

GembaLoop のアプリケーション API は 1 系統で、そのほかに用途の決まったエンドポイントが少数あります。すべて `/api/v1` の下にあります。

| 分野 | エンドポイント | 認証 |
|---|---|---|
| アプリケーションのオペレーション | `POST /api/v1/ops/{name}` | セッション Cookie + CSRF ヘッダー |
| 認証 | `GET /api/v1/auth/state`、`POST /api/v1/auth/{action}` | アクションによる |
| 写真 | `POST /api/v1/attachments`、`GET /api/v1/attachments/{id}` | セッション Cookie（アップロードは CSRF も必要） |
| バックアップ | `POST /api/v1/backup` | セッション Cookie + CSRF、管理者のみ |
| 掲示モード | `GET /api/v1/kiosk/board`、`POST /api/v1/kiosk/pair`、`POST /api/v1/kiosk/unpair` | 端末 Cookie / ペアリングコード |
| ヘルスチェック | `GET /api/v1/health` | なし |
| Open Factory Link プロバイダー | `GET /api/v1/integrations/open-factory/capabilities`、`GET /api/v1/integrations/open-factory/issues` | Bearer トークン |

`GET /q/{code}` は API ではありません。印刷した QR ラベルの遷移先で、`/app/zones/qr/{CODE}` へリダイレクトするだけです。

以下の例では、`<session cookie>` や `<csrf token>` などのプレースホルダーを実際の値に置き換えてください。例はアプリが `http://localhost:3000` で動いている前提です。

## アプリケーションのオペレーション

画面上の操作はすべて、[`src/core/ops/index.ts`](../../src/core/ops/index.ts) の共有レジストリにある「オペレーション」です。HTTP のルート（`src/app/api/v1/ops/[name]/route.ts`）とブラウザ内デモは、同じ定義を実行します。

全オペレーションの機械可読な一覧（名前、query / mutation の別、許可ロール、入力の JSON Schema）は、レジストリから [`docs/api/operations.json`](../api/operations.json) に生成されます。再生成は `pnpm openapi` で行います。内容が古いと `pnpm test` が失敗します。

### リクエスト

- メソッドは、参照系・更新系を問わず常に `POST` です。
- ボディはオペレーションの入力スキーマに合う JSON です。入力は厳格で、未知のプロパティは拒否されます。空のボディは `{}` として扱われます。ボディの上限は 1 MiB で、読み込みながら適用されます。
- `gl_session` Cookie、`X-GL-CSRF` ヘッダー、同一オリジンからのリクエストであることが必要です（[認証と CSRF](#認証と-csrf) を参照）。

### レスポンスの形式

成功時:

```json
{ "data": { "…": "operation result" } }
```

失敗時:

```json
{ "error": { "code": "CONFLICT", "message": "improvement was changed by someone else", "detail": { "currentVersion": 4 }, "requestId": "…" } }
```

すべてのレスポンスに `Cache-Control: no-store` と `X-Request-Id` ヘッダーが付きます。更新系では同じ ID が監査ログにも記録されます。

### 例

```sh
curl -X POST 'http://localhost:3000/api/v1/ops/improvements.list' \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -H 'X-GL-CSRF: <csrf token>' \
  -b 'gl_session=<session cookie>' \
  -d '{"page":1,"pageSize":25,"overdueOnly":true}'
```

### 全オペレーション共通の動作

- 未知のオペレーション名には `404 NOT_FOUND` を返します。
- 呼び出し元のロールがオペレーションの `roles` に含まれていなければ `403 FORBIDDEN` です。
- 入力は Zod で検証します。失敗すると `400 VALIDATION` と、最大 10 件の `detail.issues`（`path`、`message`）を返します。
- 各オペレーションは、呼び出し元の RLS コンテキストのもと、1 つのデータベーストランザクションで実行されます。
- 更新系は、同じトランザクション内で監査ログを 1 件書き込みます。
- 更新には、クライアントが最後に読んだ `version` を付けます。古い version の場合は `409 CONFLICT` と `detail.currentVersion` を返します。
- 再試行されうる作成系は `clientRequestId` を受け取ります。同じリクエストを繰り返しても 2 件目は作られず、既存のレコードが返ります。
- ログイン中のユーザー 1 人あたり、API 全体で 60 秒に 900 リクエストまでです。

## エラーコード

| コード | HTTP ステータス | 意味 |
|---|---|---|
| `UNAUTHORIZED` | 401 | 有効なセッションがない（またはログイン ID・パスワードが違う） |
| `FORBIDDEN` | 403 | ロールが許可されていない、CSRF またはオリジンの確認に失敗した、データベースのポリシーが行を拒否した |
| `NOT_FOUND` | 404 | 未知のオペレーション、または存在しないか呼び出し元から見えないレコード |
| `VALIDATION` | 400 | 入力が拒否された（スキーマ、サイズ、データ制約） |
| `CONFLICT` | 409 | 楽観的排他制御の失敗、または重複 |
| `INVALID_STATE` | 422 | リクエストの形式は正しいが、現在の状態では実行できない |
| `RATE_LIMITED` | 429 | リクエストが多すぎる。待ち時間が分かる場合は `Retry-After` ヘッダーを返します |
| `UPSTREAM` | 502 | 予約済み。V1 でこれを返すエンドポイントはありません。連携先の障害は `inventory.*` オペレーションの結果の中で伝えます |
| `OFFLINE` | 503 | サーバーに到達できないときにブラウザ側のクライアントが生成します。サーバーが返すことはありません |
| `INTERNAL` | 500 | 想定外のエラー。詳細はリクエスト ID とともにサーバーのログに残り、レスポンスには含めません |

## 認証と CSRF

セッションは Cookie ベースです。アプリケーションのオペレーションに API キーでアクセスする手段はありません。

| 段階 | 動作 |
|---|---|
| ログイン | `POST /api/v1/auth/login` が `gl_session` Cookie（`HttpOnly`、`SameSite=Lax`、`GL_PUBLIC_ORIGIN` が https なら `Secure`、14 日のスライド式）を発行し、CSRF トークンを返します |
| 以降のページ読み込み | `GET /api/v1/auth/state` が現在のセッションの CSRF トークンを返します |
| 状態を変えるリクエスト | 同一オリジンであること（`Sec-Fetch-Site` と `Origin` で確認）**かつ** `X-GL-CSRF: <csrf token>` を付けることが必要です |

CSRF トークンは、`GL_SECRET_KEY` を鍵としたセッショントークンの HMAC です。`Origin` ヘッダーのないリクエスト（curl などブラウザ以外のクライアント）はオリジンの確認を通りますが、CSRF ヘッダーは引き続き必要です。

### `GET /api/v1/auth/state`

認証不要です。ログイン画面に必要な情報を返します。

```sh
curl 'http://localhost:3000/api/v1/auth/state' -b 'gl_session=<session cookie>'
```

```json
{ "data": { "needsSetup": false, "signupEnabled": false, "orgName": "…", "defaultLocale": "ja", "authenticated": true, "csrf": "<csrf token>" } }
```

有効なセッションがなければ `csrf` は `null` です。

### `POST /api/v1/auth/{action}`

すべてのアクションで同一オリジンからのリクエストが必要で、受け付ける JSON は最大 4096 バイトです。

| アクション | ボディ | 補足 |
|---|---|---|
| `login` | `login`、`password` | セッション Cookie を発行し、`user` と `csrf` を返します |
| `setup` | `code`、`orgName`、`login`、`name`、`password` | 初回のみ。セットアップ完了後は `422`、コードが違えば `403` |
| `invite` | `token`、`password`、任意で `name` | 招待されたアカウントを有効化します。1 回限り |
| `reset` | `token`、`password` | 新しいパスワードを設定し、そのユーザーの全セッションをログアウトさせます。1 回限り |
| `signup` | `login`、`name`、`password` | 利用登録が有効な場合のみ。承認待ちの閲覧者アカウントを作成します |
| `logout` | （空） | セッションを削除して Cookie を消し、`Clear-Site-Data: "cache", "storage"` を返します |
| `password` | `current`、`next` | セッション + CSRF が必要。本人のほかのセッションをログアウトさせます |

パスワードは 10〜200 文字です。

```sh
curl -X POST 'http://localhost:3000/api/v1/auth/login' \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -c cookies.txt \
  -d '{"login":"<login>","password":"<password>"}'
```

レート制限: 認証不要のアクションは、クライアントとアクションごとに 5 分で 30 回まで。ログインはログイン ID ごとに 5 分で 10 回まで。パスワード変更はユーザーごとに 10 分で 8 回まで。パスワードを 8 回続けて間違えると、アカウントは 15 分間ロックされます（`429`、`Retry-After: 900`）。クライアントの識別に `X-Forwarded-For` の末尾の要素（自分のプロキシが追記したもの）を使うのは `GL_TRUST_PROXY=1` のときだけです。それ以外では、未認証のクライアントはすべて同じ枠を共有します。

ロック中のアカウントは `429` を、存在しないログイン ID は `401` を返します。この違いは、受け入れているトレードオフです。[セキュリティモデル](security.ja.md#既知の制限と受け入れているトレードオフ)を参照してください。

## 写真

### `POST /api/v1/attachments`

以下のフィールドを持つ `multipart/form-data` です。セッション + CSRF が必要です。`201` と添付の行を返します。

| フィールド | 値 |
|---|---|
| `ownerType` | `inspection`、`improvement`、`map` のいずれか |
| `ownerId` | 添付元レコードの UUID |
| `kind` | `evidence`（既定）、`before`、`after`、`background` |
| `itemKey` | 任意。チェックリスト項目のキー（点検の写真） |
| `file` | JPEG、PNG、WebP のいずれか。最大 10 MB |

サーバーはファイルのマジックバイトから実際の形式を確認し、画像を再エンコードして（これにより EXIF と GPS 情報が除去されます）、非公開の場所に保存します。上限は、点検または是正 1 件あたり 20 枚、ユーザーごとに 10 分で 60 回のアップロードです。点検の写真は `evidence` のみ、マップは `background` のみ受け付けます。リクエストには `Content-Length` の指定が必要です（curl やブラウザは自動で付けます）。指定のないアップロードは `400` で拒否します。

```sh
curl -X POST 'http://localhost:3000/api/v1/attachments' \
  -H 'Origin: http://localhost:3000' \
  -H 'X-GL-CSRF: <csrf token>' \
  -b 'gl_session=<session cookie>' \
  -F 'ownerType=improvement' -F 'ownerId=<improvement id>' -F 'kind=before' \
  -F 'file=@photo.jpg'
```

### `GET /api/v1/attachments/{id}`

画像のバイト列を返します。セッションが必要で、その写真が属する区画を呼び出し元が見られるかどうかは行レベルセキュリティが判定します（見られない場合は `404`）。レスポンスは `Cache-Control: private, no-store` で、サンドボックス化する `Content-Security-Policy` が付きます。ブラウザーもプロキシも写しを保存してはならないため、削除された写真や、呼び出し元から区画が見えなくなった写真は、次のリクエストで `404` になります。エラーのレスポンスも `no-store` です。

```sh
curl 'http://localhost:3000/api/v1/attachments/<attachment id>' -b 'gl_session=<session cookie>' -o photo.jpg
```

写真の削除は `attachments.delete` オペレーションで行います。

## バックアップ

### `POST /api/v1/backup`

管理者のみ。セッション + CSRF が必要で、10 分に 20 回までです。リクエストボディは最大 450 MiB です。

| ボディ | 結果 |
|---|---|
| `{"action":"export"}` | バックアップ文書（[バックアップと復元](../operations/backup-restore.ja.md)を参照） |
| `{"action":"restore","dryRun":true,"data":<backup>}` | 復元した場合の結果レポート。何も変更されません |
| `{"action":"restore","dryRun":false,"confirm":"RESTORE","data":<backup>}` | 全データを置き換えます |

`dryRun` の既定値は `true` です。出力、dry-run、復元は監査ログに記録されます。

```sh
curl -X POST 'http://localhost:3000/api/v1/backup' \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -H 'X-GL-CSRF: <csrf token>' \
  -b 'gl_session=<session cookie>' \
  -d '{"action":"export"}' -o backup.json
```

この方法でダウンロードしたファイルは `{"data": …}` の形式で包まれています。復元が期待するバックアップ文書は `data` の値です。設定画面から操作する場合は、この扱いは自動で行われます。

## 掲示モード（kiosk）

表示端末は短いコードでペアリングし、以後は専用の端末 Cookie（`gl_kiosk`、`HttpOnly`、`SameSite=Strict`、180 日）を保持します。ユーザーのセッションを持つことはありません。

| エンドポイント | 補足 |
|---|---|
| `POST /api/v1/kiosk/pair` | ボディは `{"code":"<8 文字のコード>"}`。コードは `kiosk.pair` オペレーションで発行し、10 分間有効で 1 回だけ使えます。クライアントごとに 10 分で 10 回まで |
| `GET /api/v1/kiosk/board` | ペアリング済み端末向けのボードデータ。データベースの `kiosk` ロールで読み取ります。端末ごとに 1 分で 30 回まで。未ペアリングまたは失効済みの場合は `401` |
| `POST /api/v1/kiosk/unpair` | 端末を失効させ、Cookie を消します |

```sh
curl -X POST 'http://localhost:3000/api/v1/kiosk/pair' \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -c kiosk-cookies.txt \
  -d '{"code":"<pairing code>"}'
```

## ヘルスチェック

### `GET /api/v1/health`

データベースが応答すれば `200 {"status":"ok"}`、そうでなければ `503 {"status":"unavailable"}` を返します。Docker のヘルスチェックが使用します。これ以外の情報は返しません。

```sh
curl 'http://localhost:3000/api/v1/health'
```

## Open Factory Link プロバイダー

GembaLoop は、互換性のために、共有契約（[`contract/open-factory-link-v1.md`](../../contract/open-factory-link-v1.md)）で定められた読み取り専用エンドポイントを 2 つ提供します。対応する Inventory Hub OSS パネル版では管理者による明示的な読み取りにのみ使い、旧 Inventory Hub OSS R4 は読み取りません。生成された OpenAPI 3.1 文書は [`contract/openapi.open-factory-link.json`](../../contract/openapi.open-factory-link.json) です。

| エンドポイント | 結果 |
|---|---|
| `GET /api/v1/integrations/open-factory/capabilities` | `{"data":{"product":"gemba-loop","contractVersion":1,"instanceId":"<uuid>","scopes":["improvement:read"]}}` |
| `GET /api/v1/integrations/open-factory/issues?inventoryInstanceId=<uuid>&locationId=<id>&itemId=<id>&page=1&pageSize=50` | 共有された是正・改善の 1 ページ分 |

- 認証は `Authorization: Bearer glp_<token>` で、`capabilities` にも必要です。トークンは設定画面（`apiTokens.create` オペレーション）で作成し、表示は 1 回限りです。保存されるのは SHA-256 ハッシュで、期限の設定と失効ができます。
- スコープは `improvement:read` です。
- `/issues` には `inventoryInstanceId` と、`locationId` / `itemId` の少なくとも一方が必要です（両方指定すると AND）。`pageSize` は最大 100 です。未知のクエリパラメーターは `400` で拒否します。
- 返すのは、その instance への明示的な外部参照があり、**かつ**「タイトルを共有」が有効な是正・改善だけです。各要素は `id`、`title`、`status`、`dueDate`、`updatedAt`、`zoneId`、`locationId`、`itemId` を持ち、`updatedAt` の降順、次に `id` の順で並びます。
- レート制限はトークンごとに 1 分で 120 回です（未知のトークンによるリクエストも 1 分で 120 回まで）。
- エラーは契約に従い、`{"error":{"code":"UNAUTHORIZED","message":"Authentication required","requestId":"…"}}` の形式です。コードは `BAD_REQUEST`、`UNAUTHORIZED`、`FORBIDDEN`、`RATE_LIMITED`、`INTERNAL` です。
- 成功した読み取りは、`integration.read` として監査ログに記録されます。

```sh
curl 'http://localhost:3000/api/v1/integrations/open-factory/issues?inventoryInstanceId=<inventory instance id>&locationId=<location id>' \
  -H 'Authorization: Bearer glp_<token>' \
  -H 'Accept: application/json'
```

利用側（コンシューマー）の動作と設定手順は [Inventory Hub 連携](../integration/inventory-hub.ja.md)を参照してください。

## 関連ドキュメント

- [アーキテクチャ概要](overview.ja.md)
- [セキュリティモデル](security.ja.md)
- [データベース](database.ja.md)
