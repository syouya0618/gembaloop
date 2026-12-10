# Screens

> **日本語要約:** アプリのすべての画面（ルート）と、その役割、対応するワイヤーフレームのパネル（①〜⑥）の一覧です。アプリ本体の画面は `/app`（サーバー API）と `/demo`（ブラウザ内データ）の両方で同じコンポーネントが描画されるため、ここに載っている画面はデモにも必ず存在します。ルートの正本は `src/client/screens/index.tsx` の `ROUTES` と `switch` 文です。画面を追加・変更したら、この一覧も同じ変更の中で更新してください。

Source of truth: the `ROUTES` constant and the `switch` in [`src/client/screens/index.tsx`](../../src/client/screens/index.tsx).

## Two shells, one set of screens

| Shell | URL prefix | Data |
|---|---|---|
| Application | `/app` | The server API, after sign-in |
| Demo | `/demo` | A database inside the browser, with a persona switcher |

Both shells render the same `Screens` component inside the same `Shell`. The paths below are relative to the prefix: `/tasks` means `/app/tasks` and `/demo/tasks`.

## Application screens

The first path segment is one of the entries of `ROUTES`: `''`, `tasks`, `inspections`, `templates`, `improvements`, `map`, `zones`, `schedule`, `records`, `reports`, `settings`, `notifications`, `signage`, `integrations`.

| Path | Component | What it does | Wireframe |
|---|---|---|---|
| `/` | `HomeScreen` | Today's completion rate, open / awaiting review / recurring / overdue improvements, my tasks today, floor map with zone states, recent improvements, improvements assigned to me. Leaders and admins also get today's tasks across the site. On phones: large shortcuts for check, report and fix | ① dashboard, ⑥ mobile |
| `/tasks` | `TasksScreen` | Today's tasks (mine or everyone), one-tap completion, tasks not recorded in the last 7 days, start an unscheduled check, drafts in progress, list of checklist templates, open a zone by QR or typed code | ⑥ mobile ("today's tasks"), entry to ② |
| `/inspections/{id}` | `InspectionScreen` | Run, save, complete and correct a checklist: item list with status, comment and photos per item, progress, carried-over improvements, save bar, correction history | ② checklist |
| `/templates/new`, `/templates/{id}` | `TemplateScreen` | Create and edit a checklist template, publish a version, duplicate, archive, list published versions | — (authoring for ②) |
| `/improvements` | `ImprovementsScreen` | Board with four columns and a list view (`?view=`), filters by zone, assignee, keyword, overdue, recurrence. Cards move by drag-and-drop or a "Move" button | ③ board |
| `/improvements/new` | `ImprovementNewScreen` | Register a finding or improvement (accepts `?zoneId=` and `?recurrenceOf=`) | ③ ("register" button) |
| `/improvements/{id}` | `ImprovementDetailScreen` | Details, status changes, action taken and review result, before / after / evidence photos, source inspection, recurrence link, Inventory Hub references, history, comments | ③ (card detail) |
| `/map` | `MapScreen` | Floor map with a detail panel for the selected zone and a list of zones; for leaders and admins the editor (rectangles, polygons, move, reshape, zoom), map settings and background upload | ④ floor map |
| `/zones/{id}` | `ZoneScreen` | One zone: state, start a check, report a finding, open improvements, recent inspections, equipment, QR label, Inventory Hub count panel | ④ ("details") |
| `/zones/qr/{code}` | `QrResolveScreen` | Resolves the code of a QR label and opens the zone, or explains why it cannot | ⑥ ("start from QR") |
| `/schedule` | `ScheduleScreen` | Four tabs: two-week rota, calendar (day / week / month) showing tasks together with the due dates of open improvements, recurring tasks with preview, closed days and exceptions. Task dialog for reassignment, swap, skip, reopen and history | ⑤ schedule and rota |
| `/records` | `RecordsScreen` | Four tabs: before / after photo comparison, inspection records, task records, plans and retrospectives | — |
| `/reports` | `ReportsScreen` | Period report with KPIs and breakdowns, print layout, CSV / JSON export | — (step ⑤ of the usage flow in the wireframe) |
| `/settings`, `/settings/{section}` | `SettingsScreen` | Sections: `help`, `zones`, `users`, `org`, `notifications`, `integration`, `signage`, `backup`, `audit`. Sections are shown according to role | — |
| `/notifications` | `NotificationsScreen` | In-app notifications, mark as read | ① (bell in the header) |
| `/signage` | `SignageScreen` | Preview of the signage board for leaders and admins | — |
| `/integrations/inventory-hub/new-issue` | `NewIssueFromInventoryScreen` | Deep-link target from Inventory Hub: shows a form and saves only on confirmation | — |

Any other path, and an id that is not a UUID where one is expected, renders a "Page not found" state with a link home.

## Navigation

| Where | Items |
|---|---|
| Sidebar (from the `lg` breakpoint) | Home, Tasks & checks, Improvements, Floor map, Schedule & rota, Photos & records, Reports, Settings |
| Bottom tab bar (below `lg`) | Home, Tasks & checks, Improvements, Floor map, and "Menu", which opens the full list |
| Header | Organisation name and date, unsent badge (when anything is waiting), notifications, account menu |

Inspections and templates highlight "Tasks & checks"; zones highlight "Floor map"; signage and integrations highlight "Settings".

## Pages outside the shell

These are plain pages without the sidebar. They exist only on a server installation, not inside `/demo`.

| Path | Purpose |
|---|---|
| `/` | Landing: sign in, start first-run setup, open the demo, open signage mode |
| `/login` | Sign in |
| `/setup` | First-run setup with the setup code |
| `/signup` | Request an account (only when self-registration is enabled) |
| `/invite/{token}` | Accept an invitation and set a password |
| `/reset/{token}` | Set a new password |
| `/kiosk` | Signage display: pair with a code, then show the board |
| `/q/{code}` | Target of printed QR labels; redirects to `/app/zones/qr/{code}` |

A visitor without a session cookie who opens anything under `/app` is redirected to `/login?next=…` and returned to the same path after signing in.

## Relation to the wireframe panels

| Panel | Implemented by |
|---|---|
| ① Dashboard (desktop) | `/` on wide screens, the sidebar and the header |
| ② Checklist / inspection | `/inspections/{id}`; authored in `/templates/{id}` |
| ③ Corrective-action board | `/improvements`, `/improvements/new`, `/improvements/{id}` |
| ④ Floor map | `/map`, `/zones/{id}` |
| ⑤ Schedule and rota | `/schedule` |
| ⑥ Mobile | The same routes below the `lg` breakpoint: `/`, `/tasks`, `/zones/qr/{code}` |

Screens without a wireframe panel (`/records`, `/reports`, `/settings`, `/notifications`, `/signage`, the integration deep link) follow the same layout rules and components.
