# States

> **日本語要約:** 「空」「読み込み中」「失敗」「権限なし」「切断」「競合」「保存中」の 7 つの状態を、画面がどう表現するかの記録です。共通の方針は、状態を偽らないことです。保存が確認できるまで成功を表示せず、取得できなかったデータを最新のように見せず、未入力を OK として扱いません。実装は主に `src/client/ui.tsx`（`QueryView`、`ErrorBox`、`Empty`、`Skeleton`）、`src/client/app.tsx`（`useOp`、`useAction`）、`src/client/shell.tsx` と `src/client/outbox.ts`（オフラインの帯と未送信）、`src/client/screens/inspection.tsx`（保存状態のバー）にあります。

The guiding rule is honesty about state: no success message before the server confirmed, no stale data presented as current, no unanswered item counted as OK.

## Overview

| State | Rendered by | What the person sees |
|---|---|---|
| Empty | `Empty` | A dashed-circle icon, a title, and where useful a hint and an action |
| Loading | `QueryView` + `Skeleton`; `Btn busy` | Shimmering placeholder rows on first load; a spinner inside the button for actions |
| Failed | `ErrorBox`; toasts | A warning icon, "Could not load", the message, and "Retry" |
| No permission | `ErrorBox` with code `FORBIDDEN` | A lock icon and "No permission", without a retry button |
| Disconnected | Offline banner, `ErrorBox` with code `OFFLINE`, unsent badge | A banner, "Disconnected" with "Retry", and a count of records waiting on the device |
| Conflict | `useAction`; `OutboxDialog` | A message that someone else changed the record, the latest version reloaded; for queued drafts a choice between two copies |
| Saving | `Btn busy`; the save bar on the checklist screen | A spinner and disabled button; a status line that names where the data is |

## Empty

`Empty` in `src/client/ui.tsx`. Used wherever a list can legitimately have no rows.

- The title says what is missing in plain words, for example "No floor map yet" or "Nothing is assigned to you today".
- A hint says what to do next when there is something to do, for example where recurring tasks are set up.
- An empty result is not an error, and it is never shown as a zero that could be mistaken for a measurement: a completion rate without scheduled work reads "n/a".

## Loading

- **First load of a query.** `QueryView` shows a `Skeleton` inside a `role="status"` region.
- **Returning to a screen or refetching.** `useOp` keeps the previous data on screen (`refreshing`) and replaces it when the new data arrives. Results are cached in memory per operation and input, so a screen you return to is filled immediately and then refreshed.
- **After any successful mutation** all mounted queries refetch.
- **Starting the app.** A centred logo, a line of text and a skeleton. The demo explains that the database is being prepared in the browser.
- **Photos.** `Photo` shows a skeleton block until the image URL is resolved.
- **Actions.** `Btn busy` replaces the button's icon with a spinner, sets `aria-busy`, and disables the button so an action cannot be sent twice.

## Failed

- **Reads.** `ErrorBox` (through `QueryView`) shows a warning icon, "Could not load", the localized message and a "Retry" button that reruns the query. If older data is on screen, it stays; the error replaces it only when there is nothing to show.
- **Writes.** `useAction` shows a red toast with the message and keeps the form as it was. Error toasts stay for 9 seconds.
- **Validation of a checklist.** When completion is refused, the screen marks every item that needs attention, selects the first one, and shows how many items to check.
- **Start-up.** "Could not start" with the reason and a "Reload" button.
- **Photos.** A failed image shows its alt text in a neutral block.
- Unexpected server errors show a generic message. Details stay in the server log under the request id.

Messages come from `errorText` in `src/client/labels.ts`: English shows the server's message; Japanese shows a specific translation when one exists, otherwise the generic text for the error code.

## No permission

- `ErrorBox` with `FORBIDDEN` shows a lock icon and "No permission". There is no retry button, because retrying cannot help.
- Screens do not offer what the role cannot do: settings sections, the map editor, checklist editing and rota actions appear only for the roles that may use them. The server and the database enforce the same rules regardless of what the screen shows.
- A record the person may not see is reported as "not found", the same as a deleted one, so its existence is not revealed.
- An improvement the person may view but not edit shows its fields read-only with a note saying who can change it.

## Disconnected

Implemented in `src/client/shell.tsx`, `src/client/outbox.ts` and `src/client/http-port.ts`.

- **Banner.** When the browser reports it is offline, a banner under the header says so and explains which three actions are kept on the device.
- **Reads.** A query that cannot reach the server shows `ErrorBox` with a Wi-Fi-off icon, "Disconnected" and "Retry". Data already on screen stays.
- **Queued writes.** Saving a checklist draft, completing a task and registering an improvement are stored on the device when the server gives no response. A toast says the record is kept on this device and not sent yet.
- **Unsent badge.** The header shows "N unsent". It opens `OutboxDialog`, which lists each waiting record as "Not sent", "Conflict" or "Rejected", with "Send now" and "Discard".
- **Records belong to their author.** Each waiting record stores who recorded it. Only that user sees and sends it. If the device holds records of another user, the current user sees only how many there are (the badge reads "Parked records" when none are their own); they are never sent under someone else's name.
- **Automatic resend.** When the browser reports it is online again, the current user's waiting records are sent in order. Sending stops at the first connectivity failure and continues later.
- **Signage.** The board shows "Live" only while its data is less than 100 seconds old and the last refresh succeeded; otherwise "Not updating", together with the time of the data on screen.
- **Integration data.** A panel that could not refresh shows the cached copy with a "Stale" badge and the time it was fetched.
- **Sign-out** with unsent records is never silent: the account dialog shows a warning, and the button reads "Discard N unsent and sign out". Signing out then removes that user's waiting records and all local checklist drafts.

The demo has no disconnected state for its data: the database is in the browser.

## Conflict

Updates carry the `version` that was read. If the record changed meanwhile, the server answers `CONFLICT`.

- **Online edit.** `useAction` shows the conflict message and immediately refetches, so the screen shows the current version. The person reviews it and repeats the change. Nothing is overwritten silently.
- **Queued checklist draft.** If the server copy changed while the draft was waiting, `OutboxDialog` marks it "Conflict" and offers two explicit choices: "Keep mine", which re-reads the current version and saves this device's answers on top of it, or "Use the server copy", which discards the waiting draft.
- **Other queued records** that the server refuses are marked "Rejected" with the server's message and stay until discarded.
- **Duplicate submissions** are not conflicts: creates carry a client request id, and a repeated request returns the existing record.

## Saving

- A success toast appears only after the server (or the in-browser database in the demo) confirmed the change.
- While a mutation is in flight the triggering button is busy and disabled.
- The checklist screen has a persistent save bar with four states:

| State | Text | When |
|---|---|---|
| `saved` | "Saved on the server" (or "Submitted (saved on the server)") | Nothing has changed since the last successful save |
| `dirty` | "Unsaved changes" | An answer was changed, or unsaved answers were restored from the device |
| `saving` | "Saving…" | A save or completion is in flight |
| `queued` | "On this device only (not sent)" | The server could not be reached; the draft is in the outbox |

Unsaved checklist answers are mirrored to the device on every change and restored after a reload, so `dirty` survives a crash or an accidental refresh.

## Related

- [components.md](components.md)
- [ADR 0006 — A small offline outbox, not offline sync](../adr/0006-offline-outbox-not-sync.md)
