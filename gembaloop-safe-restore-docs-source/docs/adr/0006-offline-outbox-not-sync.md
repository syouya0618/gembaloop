# ADR 0006 — A small offline outbox, not offline sync

> **日本語要約:** 完全なオフライン同期は実装しません。サーバーに届かないときに端末へ保留できるのは、サーバー側で冪等な 3 つの操作（点検の下書き保存、作業の完了、是正の登録）だけです。保留中の記録は「未送信」と明示し、接続が戻ると自動で再送します。競合したときは、利用者がどちらを残すかを選びます。保留した記録には記録者のユーザー ID を持たせ、本人だけが閲覧・再送できます（共用端末で他人の名前で送信されることはありません）。ログアウト時は警告を表示したうえで、本人の保留データと端末上の下書きを消します。Service Worker がキャッシュするのは静的ファイルとデータを含まない外枠だけで、API の応答や写真はキャッシュしません。

- Status: Accepted
- Scope: `src/client/outbox.ts`, `src/client/shell.tsx`, `src/client/screens/inspection.tsx`, `public/sw.js`

## Context

The application is used on tablets and phones on a shop floor where Wi-Fi drops. People must not lose a checklist they were filling in. At the same time, real offline sync (local replica, merge rules, conflict handling for every entity) is a large system that this project cannot build and verify honestly, and cached business data on shared devices is a privacy risk.

## Decision

1. **Reads need the server.** Lists and detail screens are not available offline. The UI says so.
2. **Only three operations may be queued**: `inspections.saveDraft`, `occurrences.complete`, `improvements.create`. Each is safe to repeat on the server, through an optimistic `version` or a `clientRequestId`.
3. A call is queued only when there was **no response at all** from the server. Any real answer, including validation errors and conflicts, is handled immediately.
4. Queued items are stored in the browser's local storage and shown under an "unsent" badge. They are resent automatically when the browser reports it is online, and can be resent by hand.
5. **Conflicts need a decision.** If the server copy of a checklist changed first, the item is marked as a conflict and the person chooses "keep mine" (resend on top of the current version) or "use the server copy" (discard). Other rejections are kept, with the server's message, until discarded.
6. Unsaved checklist answers are also mirrored to local storage per checklist, so a reload or crash does not lose them.
7. **Queued records belong to the person who recorded them.** Each item stores that user's id. Only that user sees it and resends it. If another person signs in on the same device first, the item stays parked: they see only a count, and it is never submitted under their name. Items without an owner are ignored.
8. **Sign-out is explicit about loss.** With unsent records, the account dialog shows a warning and the button reads "Discard N unsent and sign out". Signing out removes that user's queued records, every local checklist draft, the in-memory query cache and all service-worker caches; the server also sends `Clear-Site-Data`. Records parked by other users remain for them.
9. The service worker caches only static build assets, icons and the app shell HTML, which contains no user data. It never stores API responses or photos.
10. The outbox applies to the server-backed app only. The demo always has its database at hand.

## Consequences

- The save bar on the checklist screen always tells the truth: saved on the server, unsaved changes, saving, or on this device only.
- A device that goes offline can still finish and keep the three most common shop-floor actions.
- Photos cannot be added offline. Submitting a checklist needs a connection (only the draft is queued).
- Reloading the page while offline opens the cached shell instead of the browser's error page. The shell holds no data, so the app then says that the server cannot be reached and shows no record. The draft and the unsent items stay in local storage; the draft is displayed again, and the queued save is sent, once the server answers.
- Cache Storage is separate from the HTTP cache: `Cache-Control: no-store` on a response does not by itself keep it out. The worker therefore never handles a `/api/` request at all, and an end-to-end flow lists every cache entry after a photo was displayed to check that none is an API response.
- Queued work is tied to the browser profile and to the user; clearing site data, or signing out before reconnecting, discards it. The sign-out behaviour is deliberate for shared devices, and it is never silent.
- A record parked by a user who never returns to that device stays in local storage until the site data is cleared.
- The product must never be described as "works offline" or "offline sync".

## Alternatives considered

- **Full offline-first replication.** Rejected: cannot be implemented and verified to an honest standard in V1.
- **No offline handling at all.** Rejected: losing a half-finished checklist on a Wi-Fi drop is the most damaging failure for the main user.
- **Caching API responses in the service worker.** Rejected: stale business data shown as current, and personal data left on shared devices.
