# ADR 0003 — Inline bilingual strings instead of translation files

> **日本語要約:** 画面の文言は翻訳ファイルに分けず、`t('日本語', 'English')` の形でコードの中に 2 言語を並べて書きます。状態や分類などの共通ラベルは `src/client/labels.ts` に日英のペアで置きます。片方の言語だけを書き忘れることが型の上で起きず、依存ライブラリも不要です。代償として、3 つ目の言語を追加するにはこの仕組み自体の作り直しが必要です。

- Status: Accepted
- Scope: `src/client/app.tsx` (`useT`, `PrefsProvider`), `src/client/labels.ts`, all screens

## Context

The product must be usable in Japanese and English, and people who are not engineers should be able to change wording with an AI coding assistant. Key-based translation files make it easy to add a key in one language and forget the other, and they separate the text from the screen it belongs to.

## Decision

1. Screen text is written inline as `t('日本語', 'English')`. `t` returns the string for the current locale. Both arguments are required, so a missing translation is a type error.
2. Labels shared across screens (status, priority, category, role, zone state, task kind, result, notification kind) are pairs in `src/client/labels.ts`, together with the tone used to colour them.
3. Operations throw errors in English with a stable machine code. `errorText` in `labels.ts` shows the English message in English, and in Japanese either a specific translation of that exact message or the generic text for the error code.
4. The locale is `ja` or `en`. It comes from the person's choice on the device, else their profile, else the organisation default.
5. No i18n library, no message catalogues, no build-time extraction.

## Consequences

- Both languages are visible side by side in code review and to an AI assistant editing a screen.
- There is no "missing key" failure mode and no untranslated fallback in the UI.
- Japanese wording for a new server error message must be added to the table in `labels.ts`; until then Japanese users see the generic text for the error code.
- Adding a third language means changing the signature of `t` and every call site. This is accepted for V1.
- Text is not extractable for external translators.
- Dates and numbers are formatted by small helpers in `labels.ts` that never go through a time-zone conversion for calendar days.

## Alternatives considered

- **An i18n framework with JSON catalogues.** Rejected for V1: more moving parts, and the missing-translation problem moves to runtime.
- **English only, Japanese later.** Rejected: the primary users read Japanese.
