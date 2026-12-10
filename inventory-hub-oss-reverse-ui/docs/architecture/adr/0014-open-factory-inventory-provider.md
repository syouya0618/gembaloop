# Scoped inventory reads for Open Factory Link

**Status** Proposed for the Inventory Hub provider. The frozen contract and fictional examples live under `contract/`.

Inventory Hub serves five read endpoints under `/api/v1/integrations/open-factory` for one installation. A client authenticates with a dedicated bearer credential carrying `inventory:read`. A normal user session alone cannot call the provider. The existing inventory screens and exports work independently of a linked client.

## Credentials and database roles

An authenticated administrator issues a credential with `POST /api/v1/admin/open-factory-tokens`, sending a label and optional `days` (1–365, default 30). Save its public `id` for revocation and its one-time `token` in the calling server's secret storage. Never send the token in a URL. Rotate by issuing a replacement and revoking the former ID with `DELETE` on the same management endpoint, using a JSON body with the `id`. Mutations use the regular same-origin and session checks.

The provider stores a SHA-256 verifier of the bearer, its scope, expiry, revocation and last successful use. Issuance and revocation create regular audit events containing the public credential ID. Disabling the issuer or removing its admin role also prevents use. The reader role has no login, no RLS bypass and no business-table write privileges. A private definer function records credential use. The request login assumes `ih_ofl_reader` only within each transaction. Run migrations with the existing migration owner. Deployments with a custom restricted request login must grant it membership in `ih_ofl_reader`, just as the included template does for `inventory_runtime`.

## Inventory data

Locations and items expose the contract's named fields, in ID order. Snapshot headers and lines come from final exports of visible, exported sessions. Both reads verify the canonical SHA-256 used by normal downloads before projecting any public fields. Lines preserve the frozen order and distinguish a counted zero from an unanswered quantity. The existing format preserves labels and SKUs but no master IDs. The API therefore returns null for these links, even if a current master has the same label or SKU. The reader validates the full frozen record on the server. Each response is limited to 100 rows per page.

## Restores and clones

Normal logical backup and same-version restore preserve the workspace's `ofl_instance_id`. Issue new credentials on the restored installation. Keep an independent clone disconnected until its database owner assigns a fresh UUID with `UPDATE ih.workspace SET ofl_instance_id = gen_random_uuid() WHERE id = 1`. When starting from a physical database copy, revoke the copied credentials before connecting the clone to any client. Explicitly map the new installation in each client.
