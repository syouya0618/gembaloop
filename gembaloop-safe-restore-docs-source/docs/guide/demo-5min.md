# 5-minute demo

[日本語](demo-5min.ja.md)

`/demo` is the complete application running inside your browser. It needs no account, uses only synthetic data, and sends nothing to a server. It renders the same screens and runs the same business rules as the real app, including permissions.

There is no hosted demo. You start the app on your own machine and open `/demo` there.

## Start it

You need Node.js 22.12 or newer with Corepack enabled (`corepack enable`).

```sh
pnpm install
pnpm build
GL_DB=pglite pnpm start -H 127.0.0.1
```

Open `http://localhost:3000/demo`.

- The first load takes a few seconds while the demo database is prepared in the browser.
- `/demo` itself uses no database on the server: everything it shows lives in your browser. `GL_DB=pglite` only lets the rest of the site (the landing and sign-in pages) start without PostgreSQL; see [Installation](install.md).
- `-H 127.0.0.1` keeps the server reachable from this computer only; without it, `next start` listens on all network interfaces (`0.0.0.0`).

A bar labelled **Demo** at the top marks the demo. Use **View as** in that bar to switch between an administrator, a leader, three workers and a viewer. This replaces sign-in.

## What is in the sample site

A fictional plant with six areas (A-01 to B-03) and two pieces of equipment on one floor map, two published checklists, five recurring tasks with rotas, about two weeks of history with deliberate gaps, improvements in every stage, and a mock Inventory Hub connection. One area is restricted to one team to show zone permissions.

## The tour

Each step names the menu to open. On a phone the menu is at the bottom.

1. **See the whole site (administrator).** Open *Home*. You see today's completion rate, open and overdue improvements, the floor map with a state per zone, and today's work. A rate with nothing scheduled is shown as "n/a", not 0%.

2. **Run a check (worker).** Switch *View as* to a worker. Open *Tasks & checks* → *Start an unscheduled check*, choose zone `A-01` and the 5S checklist, and press *Start*.

3. **Report an NG.** Answer the items. Mark one as **NG** and write a comment (the checklist requires it). Leave nothing unanswered: an unanswered required item blocks completion and is never counted as OK. Press *Complete check*. The message tells you that the NG item was registered as an improvement.

4. **Work on the improvement (worker).** Open *Improvements*. The new card is in the first column. Open it, move it to *In progress*, fill in *Action taken*, and move it to *Awaiting review*. Cards can be dragged between columns or moved with the *Move* button, which also works from the keyboard.

5. **Confirm it (leader).** A worker cannot confirm the work: with reviewer separation on, only a leader or administrator can move it to *Done*. Switch *View as* to the leader and confirm it. The history on the improvement's page shows every step.

6. **Next check carries it over.** As a worker, start the same checklist for `A-01` again. Open improvements in that zone are listed as carried over. If you report NG on the same item again, the new improvement is marked as a recurrence.

7. **Rota (leader).** Open *Schedule & rota*. Look at the two-week rota, then *Recurring tasks* → edit one → *Preview 4 weeks* to see the generated days and how fairly turns are spread before anything is saved. One sample task is set to manual publishing; publish its unpublished turns from the rota view.

8. **Edit the floor map (leader).** Open *Floor map* → *Edit zones*. Drag a zone, reshape it with the handles, or draw a new rectangle or polygon for an unplaced zone. Press *Save map*.

9. **QR without a camera.** Open a zone's page and *Show QR*. Note the code printed under it. Go to *Tasks & checks* → *QR / code* and type the code: the same zone page opens.

10. **Photos.** Open *Photos & records* → *Photos* for before/after pairs. On an improvement's page, add a photo from your device; it is re-encoded in the browser.

11. **Reports.** Open *Reports*. Choose a period, then *Print / save as PDF* (your browser's print dialog) or export CSV / JSON.

12. **Mock integration.** Open *Settings* → *Integrations*: the connection is labelled as a mock. On zone `A-01`, the *Physical count* panel shows a fixture line counted as `0`.

13. **Reset.** Press *Reset* in the demo bar to return to the initial data.

## Differences from the real application

| Area | Demo | Real installation |
|---|---|---|
| Sign-in | None; persona switcher | Accounts, invite and reset links, optional self-registration |
| Data | In this browser only (IndexedDB) | PostgreSQL on your server |
| Signage | Preview only | Displays are paired with a code at `/kiosk` |
| Integration | Mock replaying shared fixtures, no network | Real requests to an allow-listed Inventory Hub |
| Photos | Re-encoded by the browser (canvas) | Re-encoded on the server |
| Offline queue | Not used (the database is local) | Three operations can wait on the device |
| Scheduling | Rolled forward when the demo is opened | In-process job at start-up and about every 10 minutes |

Everything else — screens, validation, role checks, row-level security, state machine, audit entries — is the same code.

## Good to know

- **One tab at a time.** Opening the demo in a second tab shows "The demo is already open in another tab". Close one of them and reload.
- **Your changes stay** in the browser until you press *Reset* or clear the site data.
- **Invite and reset links** created in the demo cannot be opened, because the demo has no accounts.
- *Leave demo* is in the account menu at the top right.

## Next steps

- [Installation](install.md) for a real deployment
- [Worker manual](worker-manual.md) and [Administrator manual](admin-manual.md)
- [Architecture overview](../architecture/overview.md) for how the demo and the server share one code path
