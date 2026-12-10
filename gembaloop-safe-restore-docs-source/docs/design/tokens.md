# Design tokens

> **日本語要約:** デザイントークン（色・文字・角丸・影・印刷ルール）の一覧です。正本は `src/app/globals.css` で、このページはその写しです。ライトテーマが基本値で、`data-theme="dark"` のときにダークテーマの値で上書きされます。値を変えるときは `globals.css` を編集し、このページも同じ変更の中で更新してください。

Source of truth: [`src/app/globals.css`](../../src/app/globals.css). Light values are declared on `:root`; dark values override them under `[data-theme='dark']`.

## Colour

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--bg` | `#f2f5f3` | `#090e0c` | Page background |
| `--panel` | `#ffffff` | `#101815` | Cards, sidebar, header, inputs |
| `--panel-2` | `#f6f9f7` | `#15201b` | Hover surface |
| `--line` | `#cfd9d3` | `#21312a` | Thin borders, table rules |
| `--line-strong` | `#9fb0a7` | `#3a5247` | Borders of buttons and inputs |
| `--text` | `#111b16` | `#e8f1ec` | Body text |
| `--muted` | `#4d5d55` | `#9fb2a8` | Secondary text, labels |
| `--accent` | `#0a7a3c` | `#2fdc6f` | Primary buttons, active navigation, focus ring |
| `--accent-hover` | `#086632` | `#54e889` | Primary button hover |
| `--accent-ink` | `#ffffff` | `#04130a` | Text on the accent colour |
| `--accent-soft` | `#e0f3e7` | `#11301f` | Active navigation background, selection |
| `--ok` / `--ok-soft` | `#0a7a3c` / `#e0f3e7` | `#2fdc6f` / `#11301f` | Done, OK |
| `--warn` / `--warn-soft` | `#7a4f00` / `#fdf0cf` | `#f6b93b` / `#32280d` | Awaiting review, unsent, offline |
| `--danger` / `--danger-soft` | `#b3261e` / `#fde7e5` | `#ff7a70` / `#3a1512` | Overdue, NG, high priority, destructive actions |
| `--info` / `--info-soft` | `#1b5a9e` / `#e3eefa` | `#7ab8ff` / `#11253a` | In progress, medium priority, demo bar |
| `--neutral-soft` | `#e9eeeb` | `#1a2620` | Neutral badges, skeletons, meter track |
| `--map-floor` | `#e9eeeb` | `#0d1512` | Floor-map background |

### Tones

Badges use five tones. Each tone sets a soft background, a strong text colour and a border mixed from the text colour.

| Tone class | Meaning in the UI |
|---|---|
| `tone-ok` | Done, OK, active |
| `tone-info` | In progress, medium priority |
| `tone-warn` | Awaiting review, pending, unsent, stale |
| `tone-danger` | Overdue, needs action, high priority, conflict |
| `tone-neutral` | Open, low priority, not inspected, inactive |

The mapping from statuses to tones is in [`src/client/labels.ts`](../../src/client/labels.ts) (`STATUS_TONE`, `PRIORITY_TONE`, `ZONE_TONE`). A tone is never the only signal: every badge carries text, and status badges carry an icon as well.

### Tailwind names

The tokens are exposed to Tailwind CSS 4 through `@theme inline`, so utilities such as `bg-panel`, `text-ink`, `text-muted`, `border-line`, `text-accent`, `bg-warn-soft` and `text-danger` resolve to the variables above. `--text` is exposed as `ink`, and `--panel-2` as `panel2`.

## Elevation and glow

| Token | Light | Dark |
|---|---|---|
| `--shadow` | Two soft, low-opacity shadows | A faint accent hairline plus a deeper drop shadow |
| `--glow` | 2 px accent ring | 2 px accent ring with a soft outer glow |

## Typography

| Property | Value |
|---|---|
| Font family | System fonts only: `-apple-system`, `BlinkMacSystemFont`, `Segoe UI`, `Hiragino Sans`, `Hiragino Kaku Gothic ProN`, `Noto Sans JP`, `Yu Gothic UI`, `Meiryo`, `sans-serif` |
| Base size / line height | 15 px / 1.5 |
| Headings | Weight 700, letter-spacing 0.01em |
| Inputs | 1rem |

No web font is downloaded. Japanese text is rendered with whatever the device provides, on screen and in print.

## Shape and size

| Element | Value |
|---|---|
| Card radius | 10 px (`--radius-card`) |
| Button, input, navigation item radius | 8 px |
| Badge | Fully rounded pill |
| Button height | 44 px (`.btn`), 36 px (`.btn-sm`), 54 px (`.btn-lg`) |
| Input height | 44 px minimum; text areas 88 px minimum |
| Navigation item height | 44 px |
| Segmented control button height | 40 px |
| Bottom tab bar item height | 56 px |

Primary actions and navigation use 44 px or more. Small buttons (36 px) are used for secondary actions inside rows and cards.

## Focus and motion

- `:focus-visible` draws a 2 px accent outline with a 2 px offset on every focusable element.
- Transitions are limited to background and border colour on buttons (0.12 s). The skeleton shimmer is the only looping animation.
- With `prefers-reduced-motion: reduce`, all animations and transitions are disabled.

## Themes

- The theme is `system`, `dark` or `light`. It is stored per device in `localStorage` (`gl.theme`) and applied as `data-theme` on `<html>`.
- A small inline script in the root layout sets the attribute before first paint, so the page does not flash the wrong theme.
- With `system`, the app follows `prefers-color-scheme` and reacts when it changes.
- Tailwind's `dark:` variant is bound to `[data-theme=dark]`, not to the media query.

## Overflow

The body hides horizontal overflow. Horizontal scrolling is intended in exactly two kinds of places, both marked with the `.scroll-x` class: wide data tables, and the board and month calendar on small screens.

## Print

Reports and QR labels are printed with the browser. The print rules are part of the same stylesheet.

| Rule | Effect |
|---|---|
| `@page { size: A4; margin: 14mm 12mm; }` | Page size and margins |
| `.no-print` | Hidden in print (navigation, buttons, banners) |
| `.print-break` | Starts a new page |
| Cards and table rows | `break-inside: avoid` |
| `thead` | Repeated on every page |
| Colours | White background, black text, grey borders |
| `body[data-print='qr']` | Prints only the QR label (`#qr-print`) at the top left |

Because printing uses the device's fonts, Japanese text in a PDF saved from the print dialog does not turn into missing-glyph boxes.
