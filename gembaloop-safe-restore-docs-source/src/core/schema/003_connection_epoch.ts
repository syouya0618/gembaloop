/** A fresh row identity is required even if a connection is deleted and recreated with identical settings. */
export const sql003 = `
alter table gl.connections add column connection_epoch uuid not null default pg_catalog.gen_random_uuid();

create function gl.connections_epoch_guard() returns trigger language plpgsql set search_path = pg_catalog as
$$
begin
  if tg_op = 'INSERT' then
    new.connection_epoch := pg_catalog.gen_random_uuid();
  elsif new.connection_epoch is distinct from old.connection_epoch then
    raise exception 'connection row identity is immutable' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger connections_epoch_guard before insert or update of connection_epoch
  on gl.connections for each row execute function gl.connections_epoch_guard();
`;
