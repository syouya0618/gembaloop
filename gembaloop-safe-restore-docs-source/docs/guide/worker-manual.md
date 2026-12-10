# Worker manual

[日本語](worker-manual.ja.md)

This manual is for people who record daily work, run checks and handle improvements on the floor. It applies to the **worker** role; leaders and administrators can do everything described here too. People with the **viewer** role can open the same screens but cannot record anything.

## Getting started

1. **Open your invite link.** An administrator gives you a link. Open it, choose a password of at least 10 characters, and sign in with your login. The link works once.
2. **Forgot your password?** Ask an administrator for a reset link. There is no "forgot password" e-mail.
3. **Language, theme and password** are in the account menu (the person icon at the top right).
4. **Add it to the home screen.** GembaLoop is a web app; your browser's "Add to Home Screen" / "Install" command gives it its own icon. This needs an https address.

On a phone, the main menu is at the bottom of the screen. On a tablet in landscape or a PC it is on the left.

## Home

*Home* shows what matters to you today:

- **My tasks today** — what is assigned to you, plus tasks from the last 7 days that were never recorded.
- **Completion today**, open improvements and overdue items.
- **Improvements assigned to me.**
- Three large shortcuts on a phone: *Check*, *Report*, *Fix*.

A completion rate is shown as "n/a" when nothing was scheduled. It is never shown as 0% or 100% in that case.

## Record a routine task

For work without a checklist, such as cleaning:

1. Open *Home* or *Tasks & checks*.
2. Press **Done** on the task's row.

Things to know:

- Anyone with the worker role can record a published task, not only the person on the rota.
- If the work was done on an earlier day but not recorded, you can still record it. The history shows that it was entered late.
- A task in the future cannot be recorded yet. A skipped task cannot be recorded.
- A leader can undo a record if it was a mistake.

## Run a check

A task with a checklist is recorded by completing the checklist.

1. Press **Start check** on the task (or **Resume check** if you already began). To check something that is not on today's list, use *Tasks & checks* → *Start an unscheduled check* and choose the zone and checklist.
2. For each item choose **OK**, **NG** or **N/A**, or enter the measured number or the score.
   - A number is judged against the limits of the item automatically.
   - A score of 40% of the maximum or less counts as NG.
3. Add a comment or a photo where needed. Some items require a comment or a photo when the result is NG.
4. Press **Complete check**.

Rules worth knowing:

- **Unanswered is not OK.** A required item without an answer blocks completion, and the screen jumps to the first item that needs attention.
- **NG becomes an improvement.** When the checklist is set up that way (the default), every NG item is registered as an improvement automatically when you complete the check. The same item of the same check is never registered twice. You can also register one item by hand.
- **The checklist does not change under you.** A check keeps the version of the checklist it started with, even if a leader publishes a new version meanwhile.
- **Carried over.** The check shows improvements that are still open in the same zone, and marks items that came back after an earlier fix.

### Saving

The bar at the bottom always tells you where your answers are:

| Shown | Meaning |
|---|---|
| Saved on the server | Everything is stored |
| Unsaved changes | You changed something since the last save |
| Saving… | In progress |
| On this device only (not sent) | The server could not be reached; the draft waits on this device |

**Save draft** stores your progress without checking completeness. Unsaved answers are also kept on the device, so a reload does not lose them.

### After completion

A completed check is a record. It cannot be deleted. If you find a mistake, the person who recorded it (or a leader) can enter a **correction** with a reason. The original answers stay in the correction history.

An unfinished draft can be discarded.

## Report a finding

Anything you notice can be registered, with or without a check.

1. Open *Improvements* → **New** (on a phone: the *Report* shortcut, or **Report a finding** on a zone's page).
2. Enter a title. That is enough.
3. Optionally choose the zone, category, priority and due date. You can make yourself the assignee or leave it unassigned.
4. Press **Register**. Add photos on the next screen.

## Work on an improvement

Every improvement moves through four stages:

```text
Open → In progress → Awaiting review → Done
```

- **Start**: move it to *In progress*. If nobody was assigned, you become the assignee.
- **Ask for review**: fill in *Action taken*, then move it to *Awaiting review*. Without a description of what was done, this step is refused.
- **Confirmation**: a leader or administrator confirms and moves it to *Done*, or sends it back to *In progress* with a reason. If your site has switched reviewer separation off, the assignee can confirm their own work.
- **Reopening** a finished item is done by a leader. It is counted and stays visible in the history.

On the board, drag a card to another column or use the **Move** button. In the list view you can search and filter by zone, assignee, keyword, overdue and recurrence.

What a worker may change: items you reported, items assigned to you, and unassigned items. You can assign an item to yourself but not to someone else.

On the improvement's page you can also add **before**, **after** and other evidence photos, write comments, and see the full history.

## Photos

- JPEG, PNG or WebP, up to 10 MB each, up to 20 per check or improvement.
- Photos are re-encoded when stored. Location data and other hidden information from the camera is removed.
- Photos are visible only to people who may see the zone they belong to. They never appear on signage displays.
- Adding a photo needs a connection to the server.

## QR labels

Each zone and piece of equipment has a QR label.

- **Scan the label** with your device's camera. After sign-in, the zone's page opens. From there you can start a check, report a finding, and see open improvements and recent inspections.
- **In-app scanner**: *Tasks & checks* → *QR / code*. It is offered only in browsers that support it.
- **No camera?** Type the code printed under the QR in the same place.

The label contains only the address of the zone's page. Scanning it never bypasses sign-in or permissions.

## When the connection drops

A banner tells you when you are offline. Screens then show the last loaded data.

Three things keep working and wait on your device until the connection returns:

- saving a checklist **draft**,
- marking a task as **done**,
- **registering** an improvement.

A badge at the top shows how many records are unsent. They are sent automatically when the connection is back; you can also open the badge and press **Send now**.

If someone changed the same checklist in the meantime, the waiting draft is marked as a **conflict** and you choose: *Keep mine* or *Use the server copy*.

On a shared tablet, a waiting record belongs to the person who recorded it. Only you see and send your records. If a colleague signs in before your records were sent, the records wait on the device until you sign in there again; your colleague sees only that some records are parked, and they are never sent under their name.

Limits you should know:

- This is not offline mode. Lists, photos and completing a check need the server.
- **Signing out discards your unsent records and the drafts on the device.** The account menu warns you first, and the button then reads "Discard N unsent and sign out". Reconnect and let the records send before you sign out.

## Notifications

The bell at the top shows in-app notifications: a task for you today, a new assignment, an overdue improvement, a status change or comment on your improvement. There are no push notifications in this version; check the bell when you open the app.

## If something does not work

| What you see | What to do |
|---|---|
| A message that the record "was changed by someone else" | Another person saved first. The latest version was loaded; check it and repeat your change |
| A message that you are not allowed to do something | The action needs another role, or the zone is restricted to another team. Ask a leader |
| "… not found" | The record was deleted, or you may not see its zone |
| "This task is not published yet" | A leader has not published the rota for that day |
| Sign-in says the account is temporarily locked | Wait 15 minutes, or ask an administrator for a reset link |

More cases are in [Troubleshooting](../operations/troubleshooting.md).

## Related documents

- [5-minute demo](demo-5min.md) — try everything with sample data
- [Administrator manual](admin-manual.md)
