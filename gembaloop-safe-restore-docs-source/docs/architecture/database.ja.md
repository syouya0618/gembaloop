# データベース

[English](database.md)

GembaLoop はすべてのデータを PostgreSQL の `gl` スキーマ 1 つに保存します。テーブル、ロール、権限（GRANT）、行レベルセキュリティ（RLS）ポリシー、トリガーを含むスキーマ全体は、1 本のマイグレーション [`src/core/schema/001_init.ts`](../../src/core/schema/001_init.ts) で定義されています。このページはその要約であり、正本はマイグレーションです。

同じマイグレーションが、PostgreSQL（本番）、自動テストの PGlite、`/demo` のブラウザ内 PGlite のすべてで実行されます。

## ER 図

主要なテーブルと外部キーの関係です。1 行だけの `org` テーブルと補助テーブル（`sessions`、`credentials`、`auth_tokens`、`rate_limits`、`blobs`、`audit_log`、`notifications`、`kiosk_devices`、`api_tokens`）は、下のテーブル一覧で説明します。

```mermaid
erDiagram
  users ||--o{ team_members : "belongs to"
  teams ||--o{ team_members : "has"
  teams ||--o{ zone_teams : "may access"
  zones ||--o{ zone_teams : "restricted to"
  floor_maps ||--o{ zones : "places (shape)"
  zones ||--o{ zones : "parent_id"

  templates ||--o{ template_versions : "published as"
  templates ||--o{ task_defs : "checklist for"
  zones ||--o{ task_defs : "where"
  task_defs ||--o{ occurrences : "materialised as"
  occurrences ||--o{ occurrence_assignees : "rota"
  users ||--o{ occurrence_assignees : "assigned"
  occurrences ||--o{ occurrence_events : "history"
  occurrences }o--o| inspections : "recorded by"

  template_versions ||--o{ inspections : "version fixed at start"
  zones ||--o{ inspections : "where"
  inspections ||--o{ inspection_answers : "one per item"
  inspections ||--o{ inspection_revisions : "corrections"

  inspections ||--o{ improvements : "source (NG item)"
  zones ||--o{ improvements : "where"
  users ||--o{ improvements : "assignee / reporter"
  improvements ||--o{ improvements : "recurrence_of"
  improvements ||--o{ improvement_events : "history"
  improvements ||--o{ improvement_refs : "external reference"

  zones ||--o{ zone_links : "linked storage location"
  zones ||--o{ attachments : "visibility scope"
  zones ||--o{ reviews : "plan / retrospective"
  connections ||--o{ remote_cache : "cached peer data"
```

`attachments` は `owner_type`（`inspection`、`improvement`、`map`）と `owner_id` の組で添付元を指します。これは外部キーではありません。`zone_links` と `improvement_refs` は、接続先 Inventory Hub の不透明な識別子（`instance_id`、`location_id`、`item_id`、`snapshot_id`、`line_id`）を保持するもので、こちらも外部キーではありません。

## テーブル

`gl` スキーマには 34 のテーブルがあり、これとは別に `public.gl_migrations` があります。

### 組織とユーザー

| テーブル | 用途 | 補足 |
|---|---|---|
| `org` | 組織の単一行。名称、`instance_id`、タイムゾーン、既定言語、利用登録の可否、確認者分離、定休曜日、掲示での氏名表示、セットアップ完了日時 | 主キーは定数 `true`。アプリ用ロールは行の追加・削除ができません |
| `users` | アカウント。ログイン ID（大文字小文字を区別せず一意）、表示名、ロール、状態（`pending` / `active` / `disabled`）、言語、テーマ | |
| `credentials` | scrypt によるパスワードハッシュ、ログイン失敗回数、ロック期限 | `system` コンテキストでのみ読めます |
| `sessions` | セッショントークンの SHA-256、ユーザー、有効期限、最終アクセス | `system` コンテキストのみ |
| `auth_tokens` | 一度きりのトークン（`setup`、`invite`、`reset`、`kiosk_pair`）。保存するのはハッシュだけです | 管理者は追加できますが、読めるのは `system` だけです |
| `teams`、`team_members` | チームと所属メンバー | |

### 場所

| テーブル | 用途 |
|---|---|
| `floor_maps` | 図面（名称、幅、高さ、任意の背景画像） |
| `zones` | 区画または設備。コード（大文字小文字を区別せず一意）、名称、親、マップ、`shape`（矩形または多角形の JSON）、公開識別子 `qr_code`、有効フラグ |
| `zone_teams` | 区画を閲覧できるチームの制限。行がない区画は全メンバーに見えます |

### チェックリストと定期作業

| テーブル | 用途 |
|---|---|
| `templates` | チェックリストのテンプレート。編集中の `draft` と `current_version` を持ちます |
| `template_versions` | 公開済みの不変な版（項目と設定） |
| `task_defs` | 定期作業の定義。周期、開始日・終了日、休業日の扱い、ローテーション、1 回あたりの担当人数、自動公開 |
| `calendar_days` | 日ごとの例外（`holiday` または `workday`） |
| `occurrences` | ある日の作業 1 回分（`planned` / `done` / `skipped`、`published`）。`(task_def_id, day)` で一意 |
| `occurrence_assignees` | その回の担当者 |
| `occurrence_events` | 履歴（`generate`、`publish`、`assign`、`complete`、`skip`、`reopen`） |
| `inspections` | チェックリストの実施 1 件。テンプレートの版、区画、`draft` / `submitted`、集計 |
| `inspection_answers` | 項目ごとの回答。結果（`ok` / `ng` / `na` または未入力）、数値、コメント |
| `inspection_revisions` | 提出後の訂正ごとの変更前後と理由 |

### 是正・改善と記録

| テーブル | 用途 |
|---|---|
| `improvements` | 是正・改善。欠番のない番号（`seq`）、状態、優先度、分類、区画、担当者、期限、元になった点検項目、`recurrence_of`、対応内容、確認結果、`share_title` |
| `improvement_events` | 履歴（`create`、`update`、`status`、`comment`、`attach`、`ref`） |
| `attachments` | 写真のメタデータ（添付元、種別、MIME タイプ、サイズ、保存キー、区画） |
| `blobs` | DB 内保存を使う場合の写真の実体（`GL_BLOB_STORE=db`、テスト、`/demo`） |
| `reviews` | 改善計画と振り返り |
| `notifications` | アプリ内通知。`(user_id, dedupe_key)` で重複を防ぎます |
| `audit_log` | 追記専用の監査ログ（操作者、ロール、操作、対象、リクエスト ID） |

### 端末と連携

| テーブル | 用途 |
|---|---|
| `kiosk_devices` | ペアリング済みの掲示用端末（トークンのハッシュ、最終アクセス、失効） |
| `api_tokens` | Open Factory Link のプロバイダー用トークン（ハッシュ、スコープ、期限、最終利用、失効） |
| `connections` | Inventory Hub への接続。オリジン、リンク用オリジン、暗号化済みトークン、相手の instance id、状態 |
| `remote_cache` | 接続先から取得した応答のキャッシュ |
| `zone_links` | 区画と相手側の保管場所の対応 |
| `improvement_refs` | 是正・改善に明示的に付けた外部参照 |
| `rate_limits` | レート制限用の固定ウィンドウカウンター |

## 規約

- **楽観的排他制御。** 更新可能な業務テーブルは `version int` を持ちます。更新は [`src/core/ops/kit.ts`](../../src/core/ops/kit.ts) の `occUpdate` を通り、呼び出し側の version が一致するときだけ更新されます。一致しなければ操作は `CONFLICT` で失敗します。
- **冪等な作成。** `inspections`、`occurrences`、`improvements` には一意な `client_request_id` があります。`improvements` はさらに `(source_inspection_id, source_item_key)` でも一意で、1 つの NG 項目から作られる是正は 1 件までです。
- **状態の不変条件は CHECK 制約で保証。** たとえば `occurrences` と `improvements` の `(status = 'done') = (completed_at is not null)` です。
- **日付。** 暦日は `date` 列で、アプリでは `YYYY-MM-DD` の文字列として扱います。日時は `timestamptz` で、アプリには ISO 8601 UTC の文字列として渡ります。

## ロールと権限

| ロール | ログイン | 用途 | 権限 |
|---|---|---|---|
| オーナー（Docker Compose では `gemba_owner`） | 可 | 起動時のマイグレーション、バックアップの出力、復元 | スキーマの所有者。スーパーユーザーであるか `BYPASSRLS` を持つ必要があります（後述） |
| `gemba_app` | 可 | アプリがリクエスト処理に使う接続 | 単体では何もできません（`NOINHERIT`）。`SET ROLE gl_app` だけが可能です |
| `gl_app` | 不可 | すべてのリクエストのトランザクション | `gl` スキーマの `USAGE`、テーブルの `SELECT/INSERT/UPDATE/DELETE`、関数の `EXECUTE`。DDL と `TRUNCATE` は不可 |

リクエストのトランザクションは必ず `SET LOCAL ROLE gl_app` から始まります（[`src/server/pg-db.ts`](../../src/server/pg-db.ts)）。そのため、強い権限の接続 URL を 1 本だけ使う構成でも RLS が適用されます。

`gl` のすべてのテーブルで RLS を有効化し、かつ強制（FORCE）しています。ポリシーはすべて `TO gl_app` にだけ付与されています。`SECURITY DEFINER` 関数が 6 つ（`gl.can_zone`、`gl.has_external_ref`、`gl.notify`、`gl.next_improvement_seq`、`gl.revoke_user_tokens`、`gl.purge_expired_pairing_codes`）あり、これらはオーナーとして実行され、該当するポリシーのないテーブルを読み書きします。オーナーが RLS を回避できる必要があるのはこのためです。Docker Compose の構成では、オーナーはイメージが作成する PostgreSQL のスーパーユーザーです。

サーバーは起動時にこの点を確認します。PostgreSQL を使う場合、マイグレーション用のロールがスーパーユーザーでも `BYPASSRLS` 持ちでもなければ、サーバーは `The migration role "<name>" must be a superuser or have BYPASSRLS` というエラーで起動を拒否します。この確認がなければ、補助関数が誤った結果を黙って返してしまうためです。

`gl_app` に対する GRANT レベルの制限:

| テーブル | 取り消した権限 | 効果 |
|---|---|---|
| `template_versions`、`audit_log`、`inspection_revisions`、`improvement_events`、`occurrence_events` | `UPDATE`、`DELETE` | 追記専用。行が消えるのは親の行が削除されたとき（カスケード）だけです |
| `org` | `INSERT`、`DELETE` | 組織の行は常に 1 行 |
| 全テーブル | `TRUNCATE` | |

## 行レベルセキュリティ

アプリはクエリの前に、トランザクション内だけ有効な 2 つの設定 `gl.user_id` と `gl.role` をセットします（[`src/core/db.ts` の `applyContext`](../../src/core/db.ts)）。ポリシーは補助関数を通してこれらを読みます。

| コンテキストのロール | 対象 |
|---|---|
| `admin`、`leader`、`worker`、`viewer` | ログイン中のユーザー（またはデモのペルソナ） |
| `system` | サーバー内部の処理（認証、レート制限、スケジューラー） |
| `kiosk` | ペアリング済みの掲示用端末 |
| `integration` | Open Factory Link のプロバイダーへのリクエスト |
| （未設定） | 一切アクセスできません |

補助述語: `is_member` = system、admin、leader、worker、viewer。`can_write` = system、admin、leader、worker。`is_staff` = system、admin、leader。`is_admin` = system、admin。

`gl.can_zone(zone_id)` は、区画 ID が null のとき、呼び出し元が管理者のとき、または呼び出し元がリーダー・作業者・閲覧者で、その区画にチーム制限がないか、自分の所属チームに制限されているときに真になります。

### ポリシー一覧

「メンバー」は `is_member`、「書き込み可」は `can_write`、「スタッフ」は `is_staff` を指します。

| テーブル | 読み取り | 書き込み |
|---|---|---|
| `org` | メンバー、kiosk、integration | 管理者（更新のみ） |
| `users` | メンバー。kiosk は `org.kiosk_show_names` が有効なときだけ | 追加・削除は管理者。更新は管理者、または本人の行（ロール・状態・ログイン ID の変更はトリガーが拒否します） |
| `teams`、`team_members`、`zone_teams` | メンバー | 管理者 |
| `calendar_days`、`templates`、`template_versions` | メンバー | スタッフ |
| `floor_maps` | メンバー、kiosk | スタッフ |
| `zones` | `can_zone(id)` を満たすメンバー、kiosk | スタッフ |
| `task_defs` | `can_zone(zone_id)` を満たすメンバー、kiosk | スタッフ |
| `occurrences` | 作業定義が見えるメンバーで、かつ（公開済み、またはスタッフ）。kiosk | 作業定義が見える書き込み可のロール |
| `occurrence_assignees` | 親の occurrence が見える者（kiosk を含む） | 親の occurrence が見える書き込み可のロール |
| `occurrence_events` | 親の occurrence が見えるメンバー | 親の occurrence が見える書き込み可のロール |
| `inspections` | `can_zone(zone_id)` を満たすメンバー、kiosk | `can_zone(zone_id)` を満たす書き込み可のロール |
| `inspection_answers`、`inspection_revisions` | 親の点検が見えるメンバー | 親の点検が見える書き込み可のロール |
| `improvements` | `can_zone(zone_id)` を満たすメンバー、kiosk。integration は `share_title` が有効で**かつ**外部参照がある行だけ | `can_zone(zone_id)` を満たす書き込み可のロール |
| `improvement_events` | 親の是正が見えるメンバー | 親の是正が見える書き込み可のロール |
| `improvement_refs` | メンバーまたは integration。いずれも、自分から見える是正の分だけ | 親の是正が見える書き込み可のロール |
| `attachments` | `can_zone(zone_id)` を満たすメンバー | `can_zone(zone_id)` を満たす書き込み可のロール |
| `reviews` | `can_zone(zone_id)` を満たすメンバー | スタッフ |
| `zone_links` | その区画が見えるメンバー | スタッフ |
| `notifications` | 本人の行（および system） | 追加は書き込み可のロール。更新は本人の行。削除は本人の行（および system） |
| `audit_log` | 管理者 | 追加は認証済みのすべてのコンテキスト。更新・削除は不可 |
| `connections` | メンバー | 追加・削除は管理者。更新はメンバーも可能ですが、管理者以外が変えられるのは稼働状態の列だけです（トリガー） |
| `remote_cache` | メンバー | メンバー |
| `blobs` | メンバー | 書き込み可のロール |
| `kiosk_devices`、`api_tokens` | 管理者 | 管理者 |
| `auth_tokens` | system | 管理者は追加できます。管理者は行を読めないため、失効は `gl.revoke_user_tokens` と `gl.purge_expired_pairing_codes` を通してのみ行います |
| `credentials`、`sessions`、`rate_limits` | system | system |

オペレーション層はデータベースに触れる前に同じ確認を行います（[`src/core/domain/rules.ts`](../../src/core/domain/rules.ts) と各オペレーションの `roles`）。RLS は唯一の防御ではなく、二重目の防御です。

2 つの機械用コンテキストが、構造上読めないもの:

- **`kiosk`**（掲示モード）には、`attachments`、`inspection_answers`、`inspection_revisions`、`occurrence_events`、`improvement_events`、`improvement_refs` のポリシーがありません。写真、チェックリストの回答やコメント、履歴を読むことはできません。
- **`integration`**（プロバイダー API）が読めるのは、`org`、共有されていて参照のある是正・改善、そしてその是正・改善の参照だけです。それ以外は読めません。

## トリガーと関数

| オブジェクト | 種類 | 用途 |
|---|---|---|
| `gl.touch` | 12 テーブルのトリガー | 更新時に `updated_at` を設定 |
| `gl.users_guard` | `users` のトリガー | `role`、`status`、`login` を変更できるのは管理者だけ |
| `gl.users_keep_admin` | `users` のトリガー | 最後の有効な管理者は削除・無効化・降格できません。管理者を外す操作はアドバイザリーロックで直列化されるため、2 人の管理者が同時に互いを降格しても、両方が成功することはありません |
| `gl.connections_guard` | `connections` のトリガー | 管理者以外は稼働状態の列だけ更新でき、オリジン、リンク用オリジン、トークン、相手の instance id は変更できません |
| `gl.notify` | `SECURITY DEFINER` 関数 | 重複を防いだ通知の追加（メンバーは他人の通知を読めないため） |
| `gl.can_zone` | `SECURITY DEFINER` 関数 | ポリシーが使う区画の可視性判定 |
| `gl.has_external_ref` | `SECURITY DEFINER` 関数 | `improvements` の integration 向けポリシーで使用。ポリシーの循環を避けます |
| `gl.next_improvement_seq` | `SECURITY DEFINER` 関数 | `improvements.seq` の既定値。トランザクション単位のアドバイザリーロックのもとで「最大の番号 + 1」を返すため、リクエストがロールバックされても番号が欠番になりません。区画の制限にかかわらず、すべての是正・改善が見える必要があります |
| `gl.revoke_user_tokens` | `SECURITY DEFINER` 関数 | ユーザーの未使用の招待・再設定トークンを削除します。管理者はトークンの行を読めないため、管理者による通常の `DELETE` は 1 行も対象になりません。管理者のみ実行できます |
| `gl.purge_expired_pairing_codes` | `SECURITY DEFINER` 関数 | 同じ理由で、期限切れまたは使用済みの掲示用ペアリングコードを削除します。管理者のみ実行できます |

すべての関数は `search_path` を固定し、`PUBLIC` からの `EXECUTE` を取り消しています。

## マイグレーション

- マイグレーションは [`src/core/schema/migrate.ts`](../../src/core/schema/migrate.ts) の `MIGRATIONS` に順番に並んでいます。前進のみで、ダウンマイグレーションはありません。
- 適用済みのマイグレーションは、SQL の SHA-256 チェックサムとともに `public.gl_migrations` に記録されます。適用済みの SQL が変更されていると、起動時に `Migration <id> was modified after it was applied (checksum mismatch). Applied migrations are immutable.` というエラーで停止します。
- PostgreSQL を使う場合、`GL_MIGRATE_ON_START=0` でない限り、サーバーは起動時にオーナー接続で未適用のマイグレーションを実行します。手動で適用するには `pnpm db:migrate` を使います（`MIGRATION_DATABASE_URL` を読み、なければ `DATABASE_URL` を使います）。
- スキーマを変更するときは、`001_init.ts` の隣に新しいファイルを追加し、`MIGRATIONS` の末尾に加えます。適用済みのマイグレーションは決して編集しないでください。[カスタマイズ](../guide/customization.ja.md#マイグレーションの追加)を参照してください。
- 新しいテーブルには `001_init.ts` と同じ手当てが必要です。`gl_app` への GRANT、`ENABLE` と `FORCE ROW LEVEL SECURITY`、`TO gl_app` の明示的なポリシーです。ポリシーのないテーブルはアプリから読めません。

## 関連ドキュメント

- [アーキテクチャ概要](overview.ja.md)
- [セキュリティモデル](security.ja.md)
- [バックアップと復元](../operations/backup-restore.ja.md)
- [ADR 0002 — PostgreSQL の RLS とロール](../adr/0002-postgres-rls-and-roles.md)
