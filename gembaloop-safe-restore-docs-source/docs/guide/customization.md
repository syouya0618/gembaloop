# Customization

[日本語](customization.ja.md)

GembaLoop is meant to be adapted. This guide shows where each kind of change belongs, how to check it, and gives ready-made prompts for people who work with an AI coding assistant instead of writing code themselves.

Much can be changed without touching code: checklists, recurring tasks, rotas, zones, the floor map, teams, closed days and organisation settings are all edited in the app. See the [Administrator manual](admin-manual.md).

## Where to change what

| I want to change… | Where | Notes |
|---|---|---|
| A checklist, its items or limits | In the app: *Tasks & checks* → *Checklist templates* | No code |
| Wording on one screen | The `t('日本語', 'English')` call in that screen under `src/client/screens/` | Both languages sit side by side |
| Names of statuses, priorities, categories, roles, zone states, notifications | `src/client/labels.ts` | Japanese / English pairs, plus the badge tone |
| Japanese wording of a server error | The `JA` table in `src/client/labels.ts` | Keyed by the exact English message |
| Navigation labels and order | `useNav` in `src/client/shell.tsx` | |
| Colours, radius, fonts, print margins | `src/app/globals.css` | Update `docs/design/tokens.md` too |
| A business rule: who may do what, the improvement state machine, how a score becomes NG, zone states | `src/core/domain/rules.ts` | Shared by the server and the demo; covered by unit tests |
| Recurrence and rotation rules | `src/core/domain/recurrence.ts` | |
| What an action does | The operation in `src/core/ops/*.ts` | |
| The database schema | A new migration in `src/core/schema/` | See [Adding a migration](#adding-a-migration) |
| Sample data of the demo | `src/core/seed.ts` | |
| Server limits and security behaviour | `src/server/` | Read [Security model](../architecture/security.md) first |

Do not edit `contract/*`: those files are shared with the Inventory Hub project and are checksummed.

## The one rule that keeps the demo honest

Every behaviour goes through the **operation registry**. An operation defined in `src/core/ops/` and called from a screen with `port.call('name', input)` runs identically on the server and in `/demo`. If you put logic into an API route or a screen instead, the demo and the real app drift apart.

### Adding an operation

1. Choose the file under `src/core/ops/` that matches the topic, or create one and spread it into `ops` in `src/core/ops/index.ts`.
2. Define it with `query(...)` or `mutation(...)`: the roles that may call it, a `z.strictObject` input schema, and a handler that uses `ctx.q` for SQL.
3. For updates, use `occUpdate` with the caller's `version`. For creates that may be retried, accept a `clientRequestId`.
4. Call it from a screen: `useOp('name', input)` for reads, `useAction` + `port.call('name', input)` for writes.
5. Run `pnpm openapi` to regenerate `docs/api/operations.json`.
6. Add a test under `tests/`.

The operation now exists in `/demo` as well; there is nothing else to wire up.

## Adding a migration

Migrations are forward-only and immutable once applied.

1. Create a new file next to `src/core/schema/001_init.ts`, for example `002_root_cause.ts`, that exports the SQL as a string.
2. Append it to `MIGRATIONS` in `src/core/schema/migrate.ts`: `{ id: '002_root_cause', sql: sql002 }`.
3. **Never edit `001_init.ts` or any migration that has been applied anywhere.** The server compares checksums and refuses to start if an applied migration changed.
4. For a new table, repeat what `001_init.ts` does: grant DML to `gl_app`, `enable` and `force` row-level security, and create explicit policies `to gl_app`. Without policies the application cannot read the table.
5. For a new table, also add it to `BACKUP_TABLES` in `src/core/backup.ts` (in foreign-key order), or to the volatile list if it must not be backed up. New columns of existing tables are backed up automatically.
6. Run the tests. `pnpm test` applies all migrations to an in-process database; `pnpm test:postgres:local` does the same on a real PostgreSQL.

Consequences to know about:

- The backup format records the number of migrations. A backup can be restored only into an installation with the same number, so take a fresh backup after updating.
- The demo database in a visitor's browser is migrated automatically the next time they open `/demo`.

## Checking a change

Run these before you call a change finished.

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

Then start the app (`GL_DB=pglite pnpm start`) and look at the affected screen in `/demo`, in both languages and both themes. `pnpm verify` runs the commands above together with the secret, documentation and licence checks.

If you changed an operation's name, roles or input, run `pnpm openapi` first; otherwise `pnpm test` fails because the generated API description is stale.

## Prompts for an AI coding assistant

Copy a prompt, replace the parts in angle brackets, and give it to your assistant in this repository. Each prompt asks the assistant to follow the repository rules in `AGENTS.md` and to run the checks.

After the assistant finishes, run the verification commands yourself and look at the named screen in `/demo`.

### 1. Change wording

```text
Read AGENTS.md first and follow it.
In the navigation and on every screen, rename "是正・改善" / "Improvements" to "<日本語の新しい名称>" / "<New English name>".
Change only user-visible text: the t('日本語', 'English') calls and the pairs in src/client/labels.ts. Do not rename operations, routes, database columns or files.
Keep both languages in every place you touch.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build
Report the files you changed.
```

Check in `/demo`: the sidebar, the *Improvements* board, *Home*.

### 2. Change the accent colour

```text
Read AGENTS.md first and follow it.
Change the accent colour of the dark theme to <#hex> and of the light theme to <#hex> in src/app/globals.css (--accent, --accent-hover, --accent-soft, and --accent-ink if the text on the accent colour would no longer be readable).
Keep text on the accent colour clearly readable in both themes, and do not change any other token.
Update the colour table in docs/design/tokens.md to match.
Then run: pnpm typecheck && pnpm lint && pnpm build && pnpm check:docs
```

Check in `/demo`: primary buttons, the active navigation item and the keyboard focus ring, in both themes (account menu → Theme).

### 3. Add a filter that the API already supports

```text
Read AGENTS.md first and follow it.
The operations improvements.board and improvements.list already accept an optional "priority" input (see src/core/ops/improvements.ts).
Add a "Priority" filter to the Improvements screen (src/client/screens/improvements.tsx), next to the existing zone and assignee filters, with the options All / High / Medium / Low. Use priorityLabel from src/client/labels.ts for the option text and write the control's label with t('日本語', 'English').
Do not change any operation.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Check in `/demo`: *Improvements* → choose "High": both the board and the list show only high-priority items.

### 4. Change a business rule

```text
Read AGENTS.md first and follow it.
Today a score item counts as NG when the score is 40% of the maximum or less (deriveResult in src/core/domain/rules.ts).
Change the threshold to <50>%.
Update every place that states the old number: the hint text in the checklist editor (src/client/screens/templates.tsx), the unit tests under tests/unit, and the guides under docs/guide (English and Japanese).
Do not change how number items or check items are judged.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm check:docs
```

Check in `/demo`: start the equipment checklist, enter a score just above and just below the threshold, and watch the result of the item.

### 5. Add an improvement category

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

Check in `/demo`: *Improvements* → *New*: the category is offered, can be saved, and appears in *Reports* → *Improvements by category*.

### 6. Add a field to improvements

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

Check in `/demo`: open an improvement, enter a root cause, save, reload the page: the text is still there and the history shows an edit.

### 7. Translate a server message

```text
Read AGENTS.md first and follow it.
When the server answers "<exact English message>", Japanese users currently see only the generic text for the error code.
Add a Japanese translation for exactly that message to the JA table in src/client/labels.ts: "<日本語の文言>".
Do not change the English message on the server.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Check in `/demo`: switch the language to Japanese and trigger the message.

### 8. Change how far ahead tasks are generated

```text
Read AGENTS.md first and follow it.
Recurring tasks are materialised 42 days ahead (HORIZON_DAYS in src/core/ops/schedule.ts).
Change it to <28> days.
Check that nothing else assumes 42: search the code, the tests and the docs (English and Japanese) for the number and update what refers to this horizon.
Then run: pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm check:docs
```

Check in `/demo`: press *Reset*, then *Schedule & rota* → *Calendar* and step forward by month: tasks stop at the new horizon.

## When a prompt goes wrong

- If a check fails, paste the full output back to the assistant and ask it to fix the cause, not to weaken the check.
- Never accept a change that deletes or skips a test to make it pass, edits an applied migration, or edits `contract/*`.
- If you are unsure, do not deploy. Restore the previous version of the files and try a smaller change.

## Related documents

- [Architecture overview](../architecture/overview.md)
- [Database](../architecture/database.md)
- [Design](../design/README.md)
- [`AGENTS.md`](../../AGENTS.md)
