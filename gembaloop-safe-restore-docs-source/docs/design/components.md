# Components

> **日本語要約:** 画面で共通に使う UI 部品の一覧です。部品は `src/client/ui.tsx`（汎用部品）、`src/client/floor-map.tsx`（フロアマップ）、`src/client/shell.tsx`（アプリの外枠）にあります。外部の UI ライブラリは使わず、アイコンだけ lucide-react を使っています。共通のルールは「状態を色だけで伝えない」「操作対象は十分な大きさにする」「保存や読み込みの状態を正直に表示する」の 3 つです。

Shared components live in three files. There is no external component library; icons come from `lucide-react`, and styling is Tailwind CSS utilities plus the component classes in `src/app/globals.css` (`.card`, `.btn`, `.input`, `.badge`, `.table`, `.seg`, `.navlink`, `.skeleton`).

## General components — `src/client/ui.tsx`

| Component | Purpose | Notes |
|---|---|---|
| `Badge` | Small pill with a tone (`ok`, `warn`, `danger`, `info`, `neutral`) | Always contains text; an icon is optional |
| `StatusBadge` | Improvement status | Icon + text + tone, never colour alone |
| `PriorityBadge` | Priority | Text "Priority: …" + tone |
| `ZoneStateBadge` | Zone state | Icon + text + tone |
| `OverdueBadge` | Overdue marker | Warning icon + text |
| `Btn` | Button | Variants `primary`, `danger`, `ghost`, sizes `small`, `large`. `busy` shows a spinner, sets `aria-busy` and disables the button |
| `Card` | Section container | Optional title and actions in the header |
| `PageHeader` | Page title, subtitle, back link, actions | Actions are hidden in print |
| `Field` | Label + control + hint or error | Generates the id that ties the label to the control; errors use `role="alert"` |
| `Skeleton` | Placeholder rows while loading | Hidden from assistive technology |
| `Empty` | Empty state | Icon, title, optional hint and action |
| `ErrorBox` | Failure state | Distinguishes no permission, disconnected and other failures; offers "Retry" except for no permission |
| `QueryView` | Renders one query as loading / error / data | Keeps existing data on screen while refetching |
| `Dialog` | Modal dialog | Native `<dialog>` with `showModal()`; closes on Escape, backdrop click and the close button |
| `Seg` | Segmented control | Buttons with `aria-pressed` in a labelled group |
| `Pager` | Pagination | Shows the total; previous / next buttons have accessible names |
| `Photo` | Private image | Resolves its URL through the port (authenticated route on the server, object URL in the demo); shows a skeleton while loading and the alt text if it fails |
| `PhotoPicker` | "Add photo" button | File input limited to JPEG, PNG and WebP, with the rear camera as the preferred capture source |
| `Toasts` | Transient messages | Live region; success and information messages disappear after 4.5 s, errors after 9 s; each can be dismissed |
| `Meter` | Progress bar | `role="progressbar"`; a missing value is announced as "n/a" |

`cx` is a small helper that joins class names.

## Floor map — `src/client/floor-map.tsx`

| Export | Purpose |
|---|---|
| `FloorMapView` | Read-only SVG map. Draws the background image or a grid, then each placed zone with its code, name, state text and glyph. Zones are focusable buttons when selection is enabled (Enter or Space selects) |
| `MapLegend` | Legend of the four zone states with their glyphs |
| `ShapeEl` | Renders a rectangle or polygon shape |
| `useBackground` | Loads a map's background image through the port |
| `centroid`, `shapeBox` | Geometry helpers for label placement |
| `STATE_COLOR`, `STATE_GLYPH` | Colour and glyph per zone state |

How a zone state is made recognisable without colour:

| State | Glyph | Outline | Text |
|---|---|---|---|
| OK | ✓ | Solid | "OK" |
| In progress | ● | Solid | "In progress" |
| Needs action | ! | Solid, thicker | "Needs action" |
| Not inspected | – | Dashed | "Not inspected" |

Small or compact zones show the code and the glyph only; the full label is still available as the accessible name and the tooltip. The number of open improvements follows the state when it is not zero.

The map editor (drawing, moving, reshaping, zooming) is part of `src/client/screens/map.tsx`, not of this file.

## App shell — `src/client/shell.tsx`

| Part | Behaviour |
|---|---|
| `Logo` | Two interlocking rounded shapes in the accent colour, with the wordmark unless compact |
| Skip link | "Skip to content", visible on keyboard focus |
| Sidebar | Fixed, from the `lg` breakpoint. Eight navigation links; the active one has `aria-current="page"`. The footer shows the organisation name and "Self-hosted" or "Demo (in-browser data)" |
| Header | Sticky. Menu button and compact logo below `lg`; organisation and date; unsent badge; notification bell with unread count; account button |
| Demo bar | Only in `/demo`: a "Demo" label, a notice that data stays in the browser, the persona selector and "Reset" |
| Offline banner | Shown when the browser reports it is offline |
| Bottom tab bar | Below `lg`: four destinations and "Menu". Respects the safe-area inset |
| Menu dialog | The full navigation on small screens |
| `AccountDialog` | Name and role, language, theme, change password (not in the demo), sign out or leave the demo. With unsent records it shows a warning and the sign-out button states how many will be discarded |
| `OutboxDialog` | The current user's records waiting on the device: status per item, "Send now", conflict resolution, discard. Records of other users appear only as a count |

Everything in the shell is hidden in print.

## Client hooks and helpers — `src/client/app.tsx`

| Export | Purpose |
|---|---|
| `useT` / `usePrefs` | The `t('日本語', 'English')` function, locale and theme |
| `useOp` | Loads one read operation; returns `data`, `error`, `loading`, `refreshing`, `reload` |
| `useAction` | Runs a mutation with `saving` and `error`, a toast after confirmation, and a refetch |
| `useRoute` | Path segments, query, `href()` and `go()` inside the current shell |
| `A` | In-app link: a real `<a href>` that navigates client-side on a plain click |
| `useOnline` | Whether the browser reports a connection |
| `newRequestId` | Client request id for idempotent creates |

## Rules for new components

- A state, status or result must be readable without colour: add text, and an icon or glyph.
- Use `.btn` sizes as they are. Do not make a primary action smaller than 44 px high.
- Every control needs an accessible name. Icon-only buttons get an `aria-label`; decorative icons get `aria-hidden`.
- Write both languages with `t('日本語', 'English')`.
- Use `QueryView` for reads and `useAction` for writes so that loading, failure and saving states stay consistent. See [states.md](states.md).
- Wrap anything that must not appear on paper in `.no-print`.
