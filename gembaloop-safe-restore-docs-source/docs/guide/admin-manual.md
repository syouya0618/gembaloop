# Administrator manual

[日本語](admin-manual.ja.md)

This manual is for the people who set up and run a GembaLoop site: **administrators**, and **leaders** for the parts marked as such. It assumes the server is installed ([Installation](install.md)) and the first administrator exists.

## Roles

| Capability | Viewer | Worker | Leader | Admin |
|---|:-:|:-:|:-:|:-:|
| See records of zones they may access | ✓ | ✓ | ✓ | ✓ |
| Record tasks, run checks, register and work on improvements, add photos | | ✓ | ✓ | ✓ |
| Confirm (review) improvements, reopen finished ones | | | ✓ | ✓ |
| Edit checklists, recurring tasks, rota, closed days, floor map, zones, plans and retrospectives | | | ✓ | ✓ |
| Link zones to Inventory Hub locations | | | ✓ | ✓ |
| See names in reports and exports | | | ✓ | ✓ |
| Users, teams, zone access by team, organisation settings | | | | ✓ |
| Integration connection and tokens, signage displays, backup and restore, audit log | | | | ✓ |

Administrators see every zone. Leaders, workers and viewers are subject to team restrictions on zones (see [Teams and zone access](#teams-and-zone-access)).

## First set-up, in order

1. Invite users.
2. Register zones and equipment, then place them on the floor map.
3. Create and publish checklists.
4. Create recurring tasks with their cycles and rotas.

The same list is in the app under Settings → Help.

## Users

Settings → Users & teams (administrators).

### Invite a user

1. Press **Invite**. Enter a login (for example an e-mail address), a name, a role and, optionally, teams.
2. Press **Create invite link**. The link is shown once.
3. Give the link to the person through a channel you trust. It is valid for 7 days and works once. They choose their own password.

GembaLoop does not send e-mail. Nothing reaches the person unless you hand over the link.

### Day-to-day

| Task | How |
|---|---|
| Forgotten password | **Reset link** on the user's row. Valid 24 hours, single use. Using it signs the person out everywhere. Issuing a new link revokes any earlier link of that user |
| Lost invite | **Invite link** on a pending user's row issues a new one and revokes the old |
| Change a role | The role selector on the row. It applies from the person's next request |
| Someone leaves | **Disable**. It takes effect on their next request; their records are kept |
| Approve a self-registration | **Approve** on a pending row, then set the right role (new sign-ups are viewers) |

The last active administrator cannot be disabled or demoted.

Self-registration is off by default. If you enable it under Settings → Organisation, anyone who can reach the login page can request an account, but nobody can sign in until you approve them. Administrators get a notification for each request.

## Teams and zone access

Teams serve two purposes: filtering reports, and restricting zones.

- Create a team and choose its members under Settings → Users & teams → Teams.
- To restrict a zone, edit it under Settings → Zones and tick the teams that may access it. Only an administrator can change this.

A zone **with no team ticked is visible to everyone**. A zone with teams ticked is visible only to members of those teams and to administrators. The restriction covers the zone itself and its tasks, inspections, improvements and photos, and it is enforced by the database, not only by the screens.

## Zones, equipment and the floor map

Leaders and administrators.

### Zones and equipment

Settings → Zones → **Add**. Give each a short code (for example `A-01`), a name and a kind (area or equipment). Equipment can have a parent area. Deactivating a zone hides it from selection; its records are kept.

### Floor map

1. *Floor map* → **Add map**. Enter a name and the size of the drawing surface.
2. Optionally upload a background image under **Map settings**. A background is not required: you can draw a simple plan from rectangles and polygons.
3. Press **Edit zones**. Choose a zone that is not placed yet, pick the rectangle or polygon tool and draw it. Drag to move, use the handles to reshape. Arrow keys move the selected zone (Shift for fine steps) and Delete removes it from the map.
4. Press **Save map**.

The map shows a state for every zone, as text and symbol as well as colour:

| State | Rule |
|---|---|
| Needs action | An open improvement is overdue or has high priority |
| In progress | There are open improvements, none overdue or high priority |
| Not inspected | Nothing is open, and no inspection has ever been submitted for the zone |
| OK | Inspected, and nothing is open |

### QR labels

Open a zone's page → **Show QR** → **Print label**. Post the label at the zone. The label holds only the page address built from `GL_PUBLIC_ORIGIN`; set the final address of your installation before printing.

## Checklists

Leaders and administrators. *Tasks & checks* → *Checklist templates* → **New**.

| Item setting | Meaning |
|---|---|
| Answer type | OK / NG / N/A, a number judged against a minimum and maximum, or a score from 0 to a maximum |
| Required | An unanswered required item blocks completion |
| Comment required on NG | On by default |
| Photo required on NG | Off by default |

A checklist can have up to 100 items. The template setting "register every NG item as an improvement automatically" is on by default.

**Save draft** keeps your edits without affecting anyone. **Save & publish** freezes the current content as a new version. Checks that were already started or submitted keep the version they started with; checks started afterwards use the new one. Published versions cannot be edited or deleted.

**Duplicate** makes a copy to start from. **Archive** hides a checklist from selection without touching its records.

## Recurring tasks and the rota

Leaders and administrators. *Schedule & rota*.

### Create a recurring task

*Recurring tasks* → **Add**.

| Field | Notes |
|---|---|
| Title, kind | Cleaning, inspection or other |
| Checklist | When set, the task is completed by submitting that checklist. Without one, it is completed with one tap. An inspection task needs a published checklist |
| Zone | Optional |
| Recurrence | Daily, weekly on chosen weekdays, monthly on a day of the month (the last day when the month is shorter), or every N days from the start date |
| Start, end, time | End and time are optional |
| On a closed day | *Skip* (no turn is used), *move to the next open day*, or *run anyway* |
| Rota | Members in order, and how many per turn. Turns are assigned round-robin. Leave it empty to generate tasks without an assignee |
| Publish automatically | Off means generated tasks stay hidden from workers until you publish them |

Press **Preview 4 weeks** before saving. The preview shows the days that would be generated, the closed days, and how many turns each member gets. Nothing is saved by the preview.

### How tasks are generated

- The server creates the tasks for the next 42 days. It does this when it starts and about every 10 minutes after that. No external scheduler is needed.
- Generation only adds what is missing. It never changes a task that already exists.
- Closed days do not use up a turn in the rotation, so everyone gets the same number of turns over a full cycle.
- Saving a changed definition re-plans **only the open future**. Today, the past, a rota you published by hand, recorded work and turns you reassigned by hand are left as they are.

### Closed days

Regular closed weekdays are set under Settings → Organisation. Single-day exceptions — a holiday on a working day, or a working day on a closed weekday — are set under *Schedule & rota* → *Closed days*. Past days cannot be changed. Changing a closed day re-plans the open future in the same way as editing a task.

### Working with the rota

The rota view shows two weeks; the calendar view can show a day, a week or a month. The calendar also shows the due dates of open improvements next to the tasks, with overdue ones marked. Open a task to:

| Action | Notes |
|---|---|
| Change assignees | With a reason. Published tasks notify the new assignees |
| Swap turns with another day | Both sides are recorded |
| Skip this turn | Needs a reason. Skipped tasks are left out of completion rates |
| Reopen | Undo a record or a skip, with a reason |
| See the history | Generation, publishing, every reassignment, completion (including late entries) |

Past days are closed: their assignees cannot be changed afterwards.

**Publish** the unpublished tasks of the visible period with the button in the rota view. Until then workers do not see them.

## Improvements

Everyone with the worker role can register and work on improvements; see the [Worker manual](worker-manual.md). Leaders and administrators additionally:

- **Review.** Items in *Awaiting review* need your confirmation. Move them to *Done* with a review note, or send them back to *In progress* with a reason. With reviewer separation on (the default), the assignee cannot confirm their own item.
- **Reopen** a finished item when the problem is back. The reopen count is kept.
- **Assign** items to anyone and edit any item you can see.
- **Recurrences.** When the same checklist item in the same zone is NG again after an earlier improvement, the new improvement is linked to the earlier one. Use the *Recurring only* filter and the report to follow them.

Leaders and administrators are notified when a check reports NG items and when an improvement is waiting for review.

## Plans and retrospectives

*Photos & records* → *Plans & retros*. Record a focus for a period (plan) and what happened (retrospective): goals, what went well, problems, next actions. Leaders and administrators can write them; everyone who may see the zone can read them.

## Reports and exports

*Reports* shows, for a period and optionally one zone or team: task completion, unrecorded and skipped tasks, NG findings, improvements registered and completed, average days to close, recurrences, and breakdowns by day, zone and category. The breakdown by member is shown to leaders and administrators only.

- A rate whose denominator is zero is shown as "n/a".
- A period can be up to 367 days.
- **Print / save as PDF** uses the browser's print function with a print layout (A4). There is no server-side PDF generator.
- **Export** produces CSV or JSON for task records, inspection answers or improvements, limited by the period, zone and team selected for the report, up to 5000 rows per file. CSV is UTF-8 with a byte-order mark, and cells that a spreadsheet could read as a formula are neutralised. Names are included only when a leader or administrator exports. Every export is written to the audit log.

## Signage displays

For a wall display that shows today's status without anyone signing in.

1. Settings → Signage: enter a name for the display and press **Issue pairing code**. The 8-character code is valid for 10 minutes.
2. On the display, open `/kiosk` on your installation's address and type the code.
3. The display now shows the board and refreshes every 30 seconds.

The display is read-only and is not signed in as a user. It never shows photos. Names are hidden unless you enable "Show assignee names in signage mode" under Settings → Organisation. The board is marked **Live** only while its data is recent; when refreshing fails it says so.

Revoke a display at any time under Settings → Signage. **Preview** on the same screen shows what a display shows; the preview page (`/app/signage`) is open to leaders as well.

## Notifications

Notifications are in-app only: the bell at the top. There is no push delivery and no e-mail in this version.

| Notification | Who gets it |
|---|---|
| You have a task today | The assignees of published tasks, once a day |
| A task was assigned to you | New assignees after a manual change |
| An improvement was assigned to you | The assignee |
| An improvement is overdue | The assignee, once a day while it is overdue |
| An improvement is waiting for review | Leaders and administrators |
| An improvement changed status / has a new comment | The assignee (and the reporter when it is done) |
| An inspection reported NG items | Leaders and administrators |
| A sign-up is waiting for approval | Administrators |

Nobody is notified about their own action.

## Integration, backup and audit

| Topic | Where | Guide |
|---|---|---|
| Inventory Hub connection, provider tokens, zone links | Settings → Integrations | [Inventory Hub integration](../integration/inventory-hub.md) |
| Backup and restore | Settings → Backup | [Backup and restore](../operations/backup-restore.md) |
| Audit log | Settings → Audit log | Lists every change, export and authentication event with actor and time. It is append-only |
| Organisation settings | Settings → Organisation | [Configuration](configuration.md#settings-in-the-app) |

## Routine checks for administrators

- Review pending accounts and disable accounts of people who left.
- Look at *Awaiting review* and overdue improvements.
- Take a backup regularly and keep it somewhere safe.
- Revoke displays and integration tokens that are no longer used.

## Related documents

- [Worker manual](worker-manual.md)
- [Configuration](configuration.md)
- [Troubleshooting](../operations/troubleshooting.md)
- [Security model](../architecture/security.md)
