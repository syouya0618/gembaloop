# カスタマイズ

[English](customization.md)

GembaLoop は、現場に合わせて作り変えることを前提にしています。このガイドでは、変更の種類ごとにどこを直すか、どう確認するかを示し、自分ではコードを書かずに AI コーディングアシスタントを使う方のために、そのまま使えるプロンプトを用意しています。

コードに触れずに変えられるものも多くあります。チェックリスト、定期作業、当番、区画、フロアマップ、チーム、休日、組織の設定は、すべてアプリの画面で編集します。[管理者マニュアル](admin-manual.ja.md)を参照してください。

## どこを変えるか

| 変えたいもの | 場所 | 補足 |
|---|---|---|
| チェックリスト、その項目や基準値 | アプリ内:「作業・点検」→「チェックリスト（テンプレート）」 | コード不要 |
| ある画面の文言 | `src/client/screens/` 以下のその画面にある `t('日本語', 'English')` | 2 つの言語が並んで書かれています |
| 状態、優先度、分類、ロール、区画の状態、通知の名称 | `src/client/labels.ts` | 日本語 / 英語のペアと、バッジの色調 |
| サーバーのエラーメッセージの日本語 | `src/client/labels.ts` の `JA` テーブル | 英語のメッセージと完全に一致するキーで引きます |
| ナビゲーションの名称と並び順 | `src/client/shell.tsx` の `useNav` | |
| 色、角丸、フォント、印刷の余白 | `src/app/globals.css` | `docs/design/tokens.md` も更新してください |
| 業務ルール（誰が何をできるか、是正・改善の状態遷移、採点が NG になる条件、区画の状態） | `src/core/domain/rules.ts` | サーバーとデモで共有され、単体テストがあります |
| 周期とローテーションのルール | `src/core/domain/recurrence.ts` | |
| ある操作の動作 | `src/core/ops/*.ts` のオペレーション | |
| データベースのスキーマ | `src/core/schema/` の新しいマイグレーション | [マイグレーションの追加](#マイグレーションの追加)を参照 |
| デモのサンプルデータ | `src/core/seed.ts` | |
| サーバーの上限値やセキュリティ上の動作 | `src/server/` | 先に[セキュリティモデル](../architecture/security.ja.md)を読んでください |

`contract/*` は編集しないでください。Inventory Hub プロジェクトと共有しているファイルで、チェックサムで検証されます。

## デモを正しく保つための、ただ 1 つのルール

すべての動作は**オペレーションのレジストリ**を通します。`src/core/ops/` に定義し、画面から `port.call('name', input)` で呼び出したオペレーションは、サーバーでも `/demo` でも同じように動きます。ロジックを API のルートや画面の中に書いてしまうと、デモと本番が食い違っていきます。

### オペレーションの追加

1. `src/core/ops/` 以下で、内容に合うファイルを選びます。新しく作る場合は、`src/core/ops/index.ts` の `ops` に展開して加えます。
2. `query(...)` または `mutation(...)` で定義します。呼び出せるロール、`z.strictObject` の入力スキーマ、SQL に `ctx.q` を使うハンドラーを指定します。
3. 更新には、呼び出し側の `version` を使って `occUpdate` を使います。再試行されうる作成には、`clientRequestId` を受け取るようにします。
4. 画面から呼び出します。読み取りは `useOp('name', input)`、書き込みは `useAction` と `port.call('name', input)` です。
5. `pnpm openapi` を実行して、`docs/api/operations.json` を再生成します。
6. `tests/` 以下にテストを追加します。

これで、そのオペレーションは `/demo` にも存在します。ほかに配線するものはありません。

## マイグレーションの追加

マイグレーションは前進のみで、一度適用したものは変更できません。

1. `src/core/schema/001_init.ts` の隣に、SQL を文字列として export する新しいファイル（例: `002_root_cause.ts`）を作成します。
2. `src/core/schema/migrate.ts` の `MIGRATIONS` の末尾に追加します: `{ id: '002_root_cause', sql: sql002 }`
3. **`001_init.ts` や、どこかで適用済みのマイグレーションは、決して編集しないでください。** サーバーはチェックサムを比較し、適用済みのマイグレーションが変更されていると起動を拒否します。
4. 新しいテーブルには、`001_init.ts` と同じ手当てを行います。`gl_app` への DML の GRANT、行レベルセキュリティの `enable` と `force`、`to gl_app` の明示的なポリシーの作成です。ポリシーがないと、アプリからテーブルを読めません。
5. 新しいテーブルは、`src/core/backup.ts` の `BACKUP_TABLES` にも（外部キーの順序に従って）追加します。バックアップしてはならないテーブルは、揮発性のリストに追加します。既存テーブルに追加した列は、自動的にバックアップされます。
6. テストを実行します。`pnpm test` は、プロセス内のデータベースにすべてのマイグレーションを適用します。`pnpm test:postgres:local` は、実際の PostgreSQL で同じことを行います。

知っておくべき影響:

- バックアップの形式には、マイグレーションの数が記録されます。バックアップを復元できるのは、同じ数のマイグレーションを持つインストールだけです。アップデート後は、新しいバックアップを取ってください。
- 利用者のブラウザにあるデモ用データベースは、次に `/demo` を開いたときに自動でマイグレーションされます。

## 変更の確認

変更が完了したと言う前に、次を実行してください。

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

そのあとアプリを起動し（`GL_DB=pglite pnpm start`）、影響のある画面を `/demo` で、2 つの言語と 2 つのテーマの両方で確認します。`pnpm verify` は、上記のコマンドに加えて、秘密情報・ドキュメント・ライセンスの検査をまとめて実行します。

オペレーションの名前、ロール、入力を変更した場合は、先に `pnpm openapi` を実行してください。実行しないと、生成済みの API 定義が古いために `pnpm test` が失敗します。

## AI コーディングアシスタント向けのプロンプト

プロンプトをコピーし、山かっこの部分を置き換えて、このリポジトリを開いたアシスタントに渡します。どのプロンプトも、`AGENTS.md` にあるリポジトリのルールに従い、検査を実行するよう求めています。

アシスタントの作業が終わったら、確認コマンドを自分でも実行し、指定された画面を `/demo` で確認してください。

### 1. 文言を変える

```text
Read AGENTS.md first and follow it.
In the navigation and on every screen, rename "是正・改善" / "Improvements" to "<日本語の新しい名称>" / "<New English name>".
Change only user-visible text: the t('日本語', 'English') calls and the pairs in src/client/labels.ts. Do not rename operations, routes, database columns or files.
Keep both languages in every place you touch.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build
Report the files you changed.
```

`/demo` での確認: サイドバー、「是正・改善」のボード、「ホーム」。

### 2. アクセントカラーを変える

```text
Read AGENTS.md first and follow it.
Change the accent colour of the dark theme to <#hex> and of the light theme to <#hex> in src/app/globals.css (--accent, --accent-hover, --accent-soft, and --accent-ink if the text on the accent colour would no longer be readable).
Keep text on the accent colour clearly readable in both themes, and do not change any other token.
Update the colour table in docs/design/tokens.md to match.
Then run: pnpm typecheck && pnpm lint && pnpm build && pnpm check:docs
```

`/demo` での確認: 主要なボタン、選択中のナビゲーション項目、キーボードフォーカスの枠を、両方のテーマで確認します（アカウントメニュー → テーマ）。

### 3. API がすでに対応している絞り込みを追加する

```text
Read AGENTS.md first and follow it.
The operations improvements.board and improvements.list already accept an optional "priority" input (see src/core/ops/improvements.ts).
Add a "Priority" filter to the Improvements screen (src/client/screens/improvements.tsx), next to the existing zone and assignee filters, with the options All / High / Medium / Low. Use priorityLabel from src/client/labels.ts for the option text and write the control's label with t('日本語', 'English').
Do not change any operation.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

`/demo` での確認:「是正・改善」→「高」を選ぶと、ボードと一覧の両方に優先度「高」の項目だけが表示される。

### 4. 業務ルールを変える

```text
Read AGENTS.md first and follow it.
Today a score item counts as NG when the score is 40% of the maximum or less (deriveResult in src/core/domain/rules.ts).
Change the threshold to <50>%.
Update every place that states the old number: the hint text in the checklist editor (src/client/screens/templates.tsx), the unit tests under tests/unit, and the guides under docs/guide (English and Japanese).
Do not change how number items or check items are judged.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm check:docs
```

`/demo` での確認: 設備点検のチェックリストを開始し、しきい値のすぐ上とすぐ下の点数を入力して、項目の結果を確認する。

### 5. 是正・改善の分類を追加する

```text
Read AGENTS.md first and follow it.
Add a new improvement category "<key>" (日本語: "<名称>", English: "<Name>").
Steps:
1. Add the key to CATEGORIES in src/core/domain/rules.ts.
2. The database has a CHECK constraint on gl.improvements.category. Do NOT edit src/core/schema/001_init.ts. Add a new migration file in src/core/schema/ that replaces the constraint so it accepts the new key, and append it to MIGRATIONS in src/core/schema/migrate.ts.
3. Add the label pair to CATEGORY in src/client/labels.ts.
4. Run pnpm openapi to regenerate docs/api/operations.json.
5. Add or extend a test that creates an improvement with the new category.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

`/demo` での確認:「是正・改善」→「指摘・改善を登録」で新しい分類が選べ、保存でき、「レポート」→「分類別の是正・改善」に表示される。

### 6. 是正・改善に項目を追加する

```text
Read AGENTS.md first and follow it.
Add an optional free-text field "root cause" (日本語: "原因", max 2000 characters) to improvements.
Steps:
1. New migration in src/core/schema/ adding a column root_cause text not null default '' with a length CHECK to gl.improvements. Append it to MIGRATIONS. Do not edit existing migrations.
2. In src/core/ops/improvements.ts: add the field to ImprovementRow and IMP_SELECT, to the input of improvements.update, and to the update itself. Record "edited" in the change history the same way description is handled. Keep optimistic concurrency (version) as it is.
3. Show and edit the field on the improvement detail screen (src/client/screens/improvements.tsx) with a label written as t('原因', 'Root cause').
4. Do not expose the field through the Open Factory Link provider and do not touch contract/*.
5. Run pnpm openapi, and add a test for saving and reading the field.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

`/demo` での確認: 是正・改善を開き、原因を入力して保存し、ページを再読み込みする。入力した内容が残っていて、履歴に編集が記録されている。

### 7. サーバーのメッセージを日本語にする

```text
Read AGENTS.md first and follow it.
When the server answers "<exact English message>", Japanese users currently see only the generic text for the error code.
Add a Japanese translation for exactly that message to the JA table in src/client/labels.ts: "<日本語の文言>".
Do not change the English message on the server.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

`/demo` での確認: 言語を日本語に切り替え、そのメッセージが出る操作を行う。

### 8. 作業を何日先まで生成するかを変える

```text
Read AGENTS.md first and follow it.
Recurring tasks are materialised 42 days ahead (HORIZON_DAYS in src/core/ops/schedule.ts).
Change it to <28> days.
Check that nothing else assumes 42: search the code, the tests and the docs (English and Japanese) for the number and update what refers to this horizon.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm check:docs
```

`/demo` での確認:「リセット」を押してから、「予定・当番表」→「カレンダー」で月を先へ進める。新しい日数より先には作業が作られていない。

## プロンプトがうまくいかないとき

- 検査が失敗したら、出力をすべてアシスタントに貼り付け、検査を弱めるのではなく、原因を直すよう依頼してください。
- テストを削除・スキップして通す変更、適用済みのマイグレーションを編集する変更、`contract/*` を編集する変更は、決して受け入れないでください。
- 判断に迷うときは、デプロイしないでください。ファイルを前の状態に戻し、もっと小さな変更から試してください。

## 関連ドキュメント

- [アーキテクチャ概要](../architecture/overview.ja.md)
- [データベース](../architecture/database.ja.md)
- [デザイン](../design/README.md)
- [`AGENTS.md`](../../AGENTS.md)
