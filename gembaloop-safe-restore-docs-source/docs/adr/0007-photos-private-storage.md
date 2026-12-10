# ADR 0007 — Photos are re-encoded and stored privately

> **日本語要約:** 写真は、マジックバイトで実際の形式を確認し、必ず再エンコードしてから（EXIF・GPS 情報は除去されます）、Web から直接は見えない非公開の場所に保存します。既定の保存先はローカルのボリューム（`GL_DATA_DIR/blobs`）で、`GL_BLOB_STORE=db` を指定するとデータベースに保存します。配信は認証付きのルートだけが行い、閲覧できるかどうかは RLS が判定します。写真のレスポンスは `private, no-store` で、ブラウザーやプロキシに新しい写しを残しません（以前に保存された写しをサーバーから回収することはできません）。保存先は `BlobStore` という小さなインターフェースで切り替えられますが、S3 互換のアダプターは V1 には含まれません。

- Status: Accepted
- Scope: `src/core/ops/records.ts`, `src/server/adapters.ts` (`fsBlobStore`, `sharpImages`), `src/core/adapters.ts` (`pgBlobStore`, `sniffImage`), `src/app/api/v1/attachments`

## Context

Workers attach photos of findings and before/after states. Phone photos carry EXIF data, often with GPS coordinates. Uploaded files are untrusted input. Photos may show people or confidential equipment, so they must follow the same zone permissions as the records they belong to. The product must run with local storage and no cloud bucket.

## Decision

1. **Verify by content.** The image type is detected from magic bytes (JPEG, PNG, WebP). The declared MIME type and file name are never trusted. Maximum upload size is 10 MB.
2. **Always re-encode.** On the server `sharp` decodes with a pixel limit, applies the EXIF orientation, scales to at most 2000 px on the long edge and re-encodes (PNG stays PNG; JPEG and WebP become JPEG). No metadata is kept, so EXIF and GPS data are dropped. The demo does the same with a canvas, limited to 1600 px.
3. **Private storage behind a small port.** `BlobStore` has `put`, `get`, `delete`. The default implementation writes files with generated keys under `GL_DATA_DIR/blobs` and rejects any key that would escape that directory. An alternative stores bytes in the `gl.blobs` table (`GL_BLOB_STORE=db`, also used by tests and the demo).
4. **No public URLs.** Photos are served only by `GET /api/v1/attachments/{id}`. The route requires a session, and the metadata row is read under row-level security, so a person who cannot see the zone gets "not found". The response is sent with `nosniff`, a sandboxing CSP and `Cache-Control: private, no-store` (`photoResponse` in `src/server/photo-response.ts`, the only place an image response is built; any image derived from a photo must use it too).
5. **Permissions follow the owner.** Who may add or delete a photo is decided from the owning inspection, improvement or map. Photos of a submitted checklist are records: only a leader or administrator can delete them. When an improvement moves to another zone, its photos are moved to that zone too, so visibility follows the improvement.
6. **Bounded.** At most 20 photos per inspection or improvement, and an upload rate limit per user.
7. **Signage never shows photos.** The `kiosk` database role has no policy on attachments.

## Consequences

- A photo cannot leak location metadata, and a file that is not really an image is rejected.
- Photos need a persistent volume (or `GL_BLOB_STORE=db`). They are included in the in-app backup up to 300 MB; beyond that the volume must be copied (see [Backup and restore](../operations/backup-restore.md)).
- Re-encoding costs CPU and loses the original file. Originals are not kept.
- With file storage, database rows and files are written by different mechanisms. Files are deleted only after the transaction has committed (`deleteBlob` in `src/core/ops/kit.ts`), so a rolled-back request never leaves a record pointing at a missing file. The reverse can happen: a failed transaction can leave an orphan file, which is never reachable because no row points at it.
- The Next.js image optimizer is not used for these images, so private bytes are not cached by it.
- Photos are not kept by the browser's HTTP cache. Deleting a photo, or losing access to its zone, takes effect on the next request; the price is that a photo is downloaded again each time a screen shows it, and photos are not available offline. This governs the responses the server sends. It does not reach into a browser to remove a copy that was stored there earlier under a different header, a screenshot, or an image a person saved.
- An S3-compatible adapter would be a new `BlobStore` implementation. None ships in V1.

## Alternatives considered

- **Store originals and strip metadata on download.** Rejected: one missed code path leaks GPS data.
- **Public object storage with unguessable URLs.** Rejected: URLs get shared and outlive permissions.
- **Database storage only.** Rejected as the default: it inflates database backups; kept as an option for hosts without a persistent disk.
