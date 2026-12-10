/** Legacy unbound credentials do not inherit a connection or a tenant automatically. */
export const sql002 = `
alter table gl.api_tokens add column inventory_instance_id uuid;
update gl.api_tokens set revoked_at = coalesce(revoked_at, now());
alter table gl.api_tokens add constraint api_token_bound_or_revoked
  check (inventory_instance_id is not null or revoked_at is not null);
`;
