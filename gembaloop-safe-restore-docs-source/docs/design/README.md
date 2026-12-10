# Design

> **日本語要約:** このディレクトリは、GembaLoop の画面設計の記録です。画面構成と動線の出発点は、設計初期のワイヤーフレーム（6 枚のパネルからなる静的な参考画像）です。見た目の基準は、合成サンプルデータだけで撮影した実装のスクリーンショット（`../screenshots/`）と [tokens.md](tokens.md) です。設計初期に使ったワイヤーフレームとダークテーマのコンセプト画像は、出所を確認できていないため公開物に含めていません。パネルの構成は下の表に文章で記します。ワイヤーフレームに含まれる架空の数値・誤字は仕様として扱わず、実装では実データから算出した値と正しい文言を使います。トークン、画面一覧、コンポーネント、状態の表現は、それぞれ別ファイルにまとめています。

| Document | Content |
|---|---|
| [tokens.md](tokens.md) | Colours, type, spacing and print rules, taken from `src/app/globals.css` |
| [screens.md](screens.md) | Every route, what the screen does, and the wireframe panel it corresponds to |
| [components.md](components.md) | Shared UI components and the app shell |
| [states.md](states.md) | How empty, loading, failed, no-permission, disconnected, conflict and saving states are rendered |

## Design references

| Reference | Role |
|---|---|
| An early wireframe (not distributed) | Screen structure and flows. Six numbered panels: ① dashboard (desktop), ② checklist / inspection, ③ corrective-action board, ④ floor map, ⑤ schedule and rota, ⑥ mobile. A static illustration, not a screenshot of the application. The panel numbers are used in [screens.md](screens.md) |
| [`../screenshots/`](../screenshots) + [tokens.md](tokens.md) | Visual design in both themes: graphite / deep-green surfaces, a vivid green accent, thin borders, restrained glow, cards, status colours. These are screenshots of the implemented application, taken with synthetic sample data only |

Two images were used early in the design: the wireframe above, and a dark-theme concept image that settled the palette and the card style. Their origin has not been confirmed, so neither is distributed with this repository. What they contributed is written down here in words; the screenshots and the tokens are the visual reference from here on.

## How the implementation maps to them

**From the wireframe (structure)**

- Desktop: a left sidebar, a top bar with notifications and the account menu, KPI tiles in a row, then the floor map beside today's work and recent improvements.
- Inspection: the item list with status on one side, comment and photos for the selected item on the other, and a save / complete bar at the bottom.
- Improvements: a four-column board (open, in progress, awaiting review, done) with a list view as an alternative.
- Floor map: the drawing with a detail panel for the selected zone.
- Schedule: a rota table and a calendar.
- Mobile: today's tasks first, progress, a primary action, alert cards, and large shortcuts. Below the `lg` breakpoint the sidebar is replaced by a bottom tab bar.

The route-by-route mapping is in [screens.md](screens.md).

**Appearance**

- The dark theme is the primary look: graphite and deep-green surfaces with one vivid green accent. The light theme uses the same roles and components with light values. See [tokens.md](tokens.md).
- Cards, pill badges, the accent-coloured active navigation item and the focus glow are shared by every screen; see [components.md](components.md) and the screenshots below.

## What is deliberately different

The wireframe was generated as an illustration. The following is not treated as specification.

| In the wireframe | In the application |
|---|---|
| Fixed figures such as completion percentages, counts in column headers and "1 / 4" progress | Computed from the records at load time. A rate with a zero denominator is shown as "n/a", never as 0% or 100% |
| Column counts that do not match the cards drawn below them | The board shows the true total per column and says how many more are in the list view |
| Person names, dates and zone names | Not reproduced. The demo uses its own synthetic sample data |
| Poster-style frame, captions and the usage-flow strip around the panels | Not part of any application screen |
| "Record within 3 taps" as a blanket promise | A routine task without a checklist is recorded with one tap on its row. No such claim is made for multi-item checks or required photos |
| Garbled or inconsistent glyphs typical of generated images | Wording is written by hand in Japanese and English |
| Status shown by colour alone in places | Status is always text plus an icon or glyph; colour is an addition |
| Navigation labels | The application's own labels: Home, Tasks & checks, Improvements, Floor map, Schedule & rota, Photos & records, Reports, Settings |

## Screenshots of the implementation

Reference screenshots of the implemented application, taken with the synthetic sample data, are in [`../screenshots/`](../screenshots). File names follow `<device>-<width>x<height>-<theme>-<screen>.png`, for desktop 1440×900, iPad 820×1180 and 1180×820, and phone 390×844, in both themes.

| Wireframe panel | Implemented screen |
|---|---|
| ① Dashboard | ![Home, desktop, dark theme](../screenshots/desktop-1440x900-dark-home.png) |
| ② Checklist | ![Checklist, desktop, dark theme](../screenshots/desktop-1440x900-dark-inspection.png) |
| ③ Corrective-action board | ![Improvement board, desktop, dark theme](../screenshots/desktop-1440x900-dark-improvements.png) |
| ④ Floor map | ![Floor map, desktop, dark theme](../screenshots/desktop-1440x900-dark-map.png) |
| ⑤ Schedule and rota | ![Schedule, desktop, dark theme](../screenshots/desktop-1440x900-dark-schedule.png) |
| ⑥ Mobile | <img src="../screenshots/phone-390x844-dark-home.png" alt="Home on a phone, dark theme" width="240"> |

The light theme uses the same layout: ![Home, desktop, light theme](../screenshots/desktop-1440x900-light-home.png)

Every screenshot shows the synthetic sample data only ("デモ工場 / Demo Plant", generated pictures, invented names). The automated pixel comparison (`pnpm test:visual`) compares the implementation with its own earlier state, and its baseline images are not committed yet.

## Changing the design

Change tokens in `src/app/globals.css` and update [tokens.md](tokens.md) in the same change. Keep these rules:

- Never signal a state by colour alone.
- Keep interactive targets at the sizes listed in [tokens.md](tokens.md).
- Light and dark themes must keep the same hierarchy and components.
- Do not add decoration that competes with data.

See [Customization](../guide/customization.md) for step-by-step examples.
