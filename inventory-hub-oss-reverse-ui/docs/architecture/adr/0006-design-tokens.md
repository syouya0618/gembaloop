# ADR 0006 — Design tokens and hand-written CSS

## Context

The approved design ("Industrial Future", an HTML mock that is not part of this repository) is fully specified as CSS
variables and class names. Tailwind + shadcn/ui were the first candidates considered.

## Decision

- Port the mock's tokens and component classes 1:1 into `src/app/globals.css`; all colours are CSS variables in one place.
- Themes: `data-theme` = `dark` (Midnight Steel), `light` (Arctic Steel) or `system` (resolved by `prefers-color-scheme`),
  stored in a cookie and rendered by the server → correct colours on first paint, **no inline script** needed (strict CSP).
- Components are small hand-written React components (`src/components/ui.tsx`); dialogs use the native `<dialog>`
  element (focus trap, Escape, inert background); icons are the mock's own line icons as JSX (no icon dependency,
  no `dangerouslySetInnerHTML` anywhere — enforced by lint).
- Accessibility adjustments, checked by `tests/unit/i18n-and-config.test.ts` (WCAG AA ≥ 4.5:1):
  - dark `--muted` `#94a7bb` → `#9fb1c4`
  - light `--accentBg` `#e2f5f0` → `#e7f7f3` (accent text on tinted pills was 4.49:1)
  - status is never colour-only (pills carry text), touch targets ≥ 44 px on phones, reduced-motion respected.

## Consequences

Fewer dependencies and pixel-faithful to the approved mock; restyling = editing CSS variables
(docs/customization/README.md). No Tailwind utility classes to learn.
