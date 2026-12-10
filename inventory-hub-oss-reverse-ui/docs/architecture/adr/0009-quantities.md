# ADR 0009 — Integer quantities; NULL ≠ 0

## Decision

- `count_lines.quantity` is `integer NULL` with `CHECK (quantity BETWEEN 0 AND 999999999)`.
- **NULL = not counted yet. 0 = counted, nothing there.** The UI shows "—" / "未入力" vs. "0", exports carry an explicit
  state column, statistics count 0 as counted.
- The completion rate is shown only when the session has **planned targets** (lines prepared from the item master or
  imported); otherwise a percentage would have no basis and is hidden.
- Decimals (e.g. kg with grams) are out of scope for V1: count in the smallest unit (g, ml) or see
  docs/customization (extension example).
