# バックアップと復元 / Backup and restore

> **English summary.** A backup is one JSON file with every table (including users' password hashes and the audit log —
> treat it as a secret). Create it from _Settings → Data & backup_ (admin password required) or with `pnpm db:backup`.
> Restore with `pnpm db:restore -- <file> --confirm` into a **new, empty** database: it migrates, inserts everything in one
> transaction, checks row counts and the audit hash chain, and rolls back on any mismatch. Verified locally:
> backup → restore into a fresh embedded database → app started on the copy → sign-in, sessions, exports and audit verified.

## いつ取るか

- 棚卸しの **前と締了後**、それ以外は週1回。アプリ更新前にも。
- 保存先は **別の場所**（外付けディスク、別のクラウド）。最低3世代を保持。
- バックアップにはパスワードのハッシュと監査ログが含まれます。**他人に渡さず、暗号化した場所に保管** してください。

## 取り方

| 方法                      | 手順                                                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 画面（管理者）            | 設定・導入 → データとバックアップ → パスワードを入力 → 「バックアップをダウンロード」                      |
| コマンド                  | `pnpm db:backup`（組込みDBはサーバー停止中のみ。PostgreSQL は稼働中でも可）→ `backups/` に保存（権限 600） |
| PostgreSQL の機能（任意） | `pg_dump -Fc` やプロバイダの自動バックアップも併用可。**V1 では未検証**                                    |

## 戻し方（新しい空のデータベースへ）

```bash
# 1. 新しい保存先を用意（組込みDBなら新しいフォルダ名、PostgreSQL なら新しい空のDB）
# 2. 同じバージョンのアプリで:
DATABASE_URL=pglite:./data/restored pnpm db:restore -- backups/inventory-hub-backup-YYYYMMDDhhmmss.json --confirm
# 3. その DATABASE_URL でアプリを起動し、管理者でログインして内容を確認
```

- 既にデータがあるDBには **復元しません**（上書き事故防止）。
- 監査ログのハッシュ連鎖が壊れている（改ざんされた）バックアップは拒否します。
- 利用者のパスワードはそのまま。全員もう一度ログインが必要です。
- バックアップと異なるバージョンのアプリでは復元しません（同じバージョンで復元 → その後アップデート）。

## Docker Compose の場合（**未検証**：CI はスタックの起動までしか確かめていません）

コンテナには pnpm が入っていないため、スクリプトを `node` で直接実行します（設定はコンテナの環境変数が使われます）。

```bash
# バックアップ（稼働中でも可）→ ホストへコピー
docker compose exec app node scripts/db-backup.ts
docker compose exec app ls backups
docker compose cp app:/app/backups/inventory-hub-backup-YYYYMMDDhhmmss.json ./

# 復元: 同じサーバーに新しい空のデータベースを作り、そこへ復元
docker compose exec db createdb -U inventory_owner inventory_restored
docker compose cp ./inventory-hub-backup-YYYYMMDDhhmmss.json app:/app/backups/restore.json
docker compose exec app sh -c 'DATABASE_URL="${DATABASE_URL%/*}/inventory_restored" MIGRATION_DATABASE_URL="${MIGRATION_DATABASE_URL%/*}/inventory_restored" node scripts/db-restore.ts backups/restore.json --confirm'

# 内容を確認したら、アプリを止めてデータベースを入れ替える（古いものは inventory_old として残る）
docker compose stop app
docker compose exec db psql -U inventory_owner -d postgres -c "ALTER DATABASE inventory RENAME TO inventory_old" -c "ALTER DATABASE inventory_restored RENAME TO inventory"
docker compose start app
```

画面からのバックアップ（設定・導入 → データとバックアップ）は Docker でもそのまま使えます。

## 復元の練習（推奨）

年1回、別フォルダへ復元してログイン・件数・出力のダウンロードを確認してください。
