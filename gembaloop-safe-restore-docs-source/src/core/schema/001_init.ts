/**
 * 001 — initial schema for GembaLoop V1.
 * Forward-only. Never edit after release; add a new migration instead.
 * Conventions: schema `gl`; restricted role `gl_app` (no DDL, RLS forced);
 * every function pins search_path; EXECUTE is revoked from PUBLIC.
 */
export const sql001 = String.raw`
create schema if not exists gl;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'gl_app') then
    create role gl_app nologin;
  end if;
exception when duplicate_object or unique_violation then
  null; -- created concurrently by another database of the same cluster
end $$;

-- ---------------------------------------------------------------- context
create function gl.ctx_user() returns uuid language sql stable set search_path = pg_catalog as
$$ select nullif(current_setting('gl.user_id', true), '')::uuid $$;

create function gl.ctx_role() returns text language sql stable set search_path = pg_catalog as
$$ select coalesce(nullif(current_setting('gl.role', true), ''), 'none') $$;

create function gl.is_staff() returns boolean language sql stable set search_path = pg_catalog as
$$ select gl.ctx_role() in ('system', 'admin', 'leader') $$;

create function gl.is_admin() returns boolean language sql stable set search_path = pg_catalog as
$$ select gl.ctx_role() in ('system', 'admin') $$;

create function gl.can_write() returns boolean language sql stable set search_path = pg_catalog as
$$ select gl.ctx_role() in ('system', 'admin', 'leader', 'worker') $$;

create function gl.is_member() returns boolean language sql stable set search_path = pg_catalog as
$$ select gl.ctx_role() in ('system', 'admin', 'leader', 'worker', 'viewer') $$;

create function gl.touch() returns trigger language plpgsql set search_path = pg_catalog as
$$ begin new.updated_at := now(); return new; end $$;

-- ---------------------------------------------------------------- organisation & people
create table gl.org (
  id boolean primary key default true check (id),
  name text not null default 'GembaLoop' check (char_length(name) between 1 and 120),
  instance_id uuid not null default gen_random_uuid(),
  timezone text not null default 'Asia/Tokyo',
  default_locale text not null default 'ja' check (default_locale in ('ja', 'en')),
  signup_enabled boolean not null default false,
  reviewer_separation boolean not null default true,
  closed_weekdays jsonb not null default '[0,6]'::jsonb,
  kiosk_show_names boolean not null default false,
  setup_completed_at timestamptz,
  version int not null default 1,
  updated_at timestamptz not null default now()
);
insert into gl.org default values;

create table gl.users (
  id uuid primary key default gen_random_uuid(),
  login text not null check (char_length(login) between 3 and 200),
  name text not null check (char_length(name) between 1 and 80),
  role text not null check (role in ('admin', 'leader', 'worker', 'viewer')),
  status text not null default 'active' check (status in ('pending', 'active', 'disabled')),
  locale text check (locale in ('ja', 'en')),
  theme text not null default 'system' check (theme in ('system', 'dark', 'light')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index users_login_key on gl.users (lower(login));

create table gl.credentials (
  user_id uuid primary key references gl.users (id) on delete cascade,
  password_hash text not null,
  failed_count int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

create table gl.sessions (
  id_hash text primary key,
  user_id uuid not null references gl.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  user_agent text
);
create index sessions_user_idx on gl.sessions (user_id);

create table gl.auth_tokens (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('setup', 'invite', 'reset', 'kiosk_pair')),
  token_hash text not null unique,
  user_id uuid references gl.users (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by uuid references gl.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table gl.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 1 and 80),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table gl.team_members (
  team_id uuid not null references gl.teams (id) on delete cascade,
  user_id uuid not null references gl.users (id) on delete cascade,
  primary key (team_id, user_id)
);

-- ---------------------------------------------------------------- places
create table gl.floor_maps (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  width int not null default 1200 check (width between 100 and 10000),
  height int not null default 700 check (height between 100 and 10000),
  background_id uuid,
  sort int not null default 0,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table gl.zones (
  id uuid primary key default gen_random_uuid(),
  code text not null check (char_length(code) between 1 and 24),
  name text not null check (char_length(name) between 1 and 80),
  kind text not null default 'area' check (kind in ('area', 'equipment')),
  parent_id uuid references gl.zones (id) on delete set null,
  map_id uuid references gl.floor_maps (id) on delete set null,
  shape jsonb,
  qr_code text not null unique,
  active boolean not null default true,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index zones_code_key on gl.zones (lower(code));

create table gl.zone_teams (
  zone_id uuid not null references gl.zones (id) on delete cascade,
  team_id uuid not null references gl.teams (id) on delete cascade,
  primary key (zone_id, team_id)
);

-- A zone with no team restriction is visible to every member; a restricted zone only to its teams (and admins).
create function gl.can_zone(zid uuid) returns boolean language sql stable security definer set search_path = gl, pg_catalog as
$$
  select zid is null
      or gl.is_admin()
      or (gl.ctx_role() in ('leader', 'worker', 'viewer') and (
            not exists (select 1 from gl.zone_teams zt where zt.zone_id = zid)
            or exists (select 1 from gl.zone_teams zt join gl.team_members tm on tm.team_id = zt.team_id
                        where zt.zone_id = zid and tm.user_id = gl.ctx_user())))
$$;

-- ---------------------------------------------------------------- templates
create table gl.templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  category text not null default '5s' check (category in ('5s', 'cleaning', 'equipment', 'safety', 'quality', 'other')),
  archived boolean not null default false,
  current_version int not null default 0,
  draft jsonb not null default '{"items":[],"settings":{}}'::jsonb,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Published versions are immutable (no UPDATE/DELETE grant for gl_app).
create table gl.template_versions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references gl.templates (id) on delete restrict,
  version int not null check (version > 0),
  name text not null,
  items jsonb not null,
  settings jsonb not null default '{}'::jsonb,
  created_by uuid references gl.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (template_id, version)
);

-- ---------------------------------------------------------------- recurring work
create table gl.task_defs (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120),
  kind text not null default 'cleaning' check (kind in ('cleaning', 'inspection', 'other')),
  template_id uuid references gl.templates (id) on delete restrict,
  zone_id uuid references gl.zones (id) on delete set null,
  recurrence jsonb not null,
  start_date date not null,
  end_date date,
  on_closed text not null default 'skip' check (on_closed in ('skip', 'next', 'run')),
  start_time text check (start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  assignees_per int not null default 1 check (assignees_per between 1 and 10),
  rotation jsonb not null default '[]'::jsonb,
  auto_publish boolean not null default true,
  active boolean not null default true,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);

create table gl.calendar_days (
  day date primary key,
  kind text not null check (kind in ('holiday', 'workday')),
  name text not null default ''
);

create table gl.inspections (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references gl.templates (id) on delete restrict,
  template_version_id uuid not null references gl.template_versions (id) on delete restrict,
  zone_id uuid references gl.zones (id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'submitted')),
  note text not null default '',
  summary jsonb not null default '{}'::jsonb,
  started_by uuid references gl.users (id) on delete set null,
  started_at timestamptz not null default now(),
  submitted_by uuid references gl.users (id) on delete set null,
  submitted_at timestamptz,
  client_request_id text unique,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  check ((status = 'submitted') = (submitted_at is not null))
);
create index inspections_zone_idx on gl.inspections (zone_id, submitted_at desc);

create table gl.occurrences (
  id uuid primary key default gen_random_uuid(),
  task_def_id uuid not null references gl.task_defs (id) on delete cascade,
  day date not null,
  seq int not null default 0,
  status text not null default 'planned' check (status in ('planned', 'done', 'skipped')),
  published boolean not null default false,
  note text not null default '',
  completed_at timestamptz,
  completed_by uuid references gl.users (id) on delete set null,
  inspection_id uuid references gl.inspections (id) on delete set null,
  client_request_id text unique,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (task_def_id, day),
  check ((status = 'done') = (completed_at is not null))
);
create index occurrences_day_idx on gl.occurrences (day);

create table gl.occurrence_assignees (
  occurrence_id uuid not null references gl.occurrences (id) on delete cascade,
  user_id uuid not null references gl.users (id) on delete cascade,
  primary key (occurrence_id, user_id)
);
create index occurrence_assignees_user_idx on gl.occurrence_assignees (user_id);

create table gl.occurrence_events (
  id uuid primary key default gen_random_uuid(),
  occurrence_id uuid not null references gl.occurrences (id) on delete cascade,
  actor_id uuid references gl.users (id) on delete set null,
  kind text not null check (kind in ('generate', 'publish', 'assign', 'complete', 'skip', 'reopen')),
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index occurrence_events_occ_idx on gl.occurrence_events (occurrence_id, at);

create table gl.inspection_answers (
  inspection_id uuid not null references gl.inspections (id) on delete cascade,
  item_key text not null,
  result text check (result in ('ok', 'ng', 'na')),
  num numeric,
  comment text not null default '' check (char_length(comment) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (inspection_id, item_key)
);

create table gl.inspection_revisions (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references gl.inspections (id) on delete cascade,
  actor_id uuid references gl.users (id) on delete set null,
  reason text not null check (char_length(reason) between 1 and 500),
  before jsonb not null,
  after jsonb not null,
  at timestamptz not null default now()
);

-- ---------------------------------------------------------------- corrective actions / kaizen
-- Human-facing ticket numbers (#1, #2, …) are gapless: a rolled-back request or a restart never burns a number.
-- Creation is serialised by a transaction-scoped advisory lock; SECURITY DEFINER because the caller may not be
-- allowed to see every improvement (zone scoping) and must still get a globally unique number.
create function gl.next_improvement_seq() returns int language plpgsql volatile security definer set search_path = gl, pg_catalog as
$$
declare n int;
begin
  perform pg_advisory_xact_lock(74100001);
  select coalesce(max(seq), 0) + 1 into n from gl.improvements;
  return n;
end $$;

create table gl.improvements (
  id uuid primary key default gen_random_uuid(),
  seq int not null unique default gl.next_improvement_seq(),
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '' check (char_length(description) <= 4000),
  status text not null default 'open' check (status in ('open', 'in_progress', 'review', 'done')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  category text not null default '5s' check (category in ('5s', 'safety', 'quality', 'efficiency', 'environment', 'equipment', 'other')),
  zone_id uuid references gl.zones (id) on delete set null,
  assignee_id uuid references gl.users (id) on delete set null,
  reporter_id uuid references gl.users (id) on delete set null,
  due_date date,
  source_inspection_id uuid references gl.inspections (id) on delete set null,
  source_item_key text,
  recurrence_of uuid references gl.improvements (id) on delete set null,
  action_taken text not null default '' check (char_length(action_taken) <= 4000),
  review_note text not null default '' check (char_length(review_note) <= 2000),
  reviewed_by uuid references gl.users (id) on delete set null,
  reviewed_at timestamptz,
  completed_at timestamptz,
  reopened_count int not null default 0,
  share_title boolean not null default false,
  client_request_id text unique,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_inspection_id, source_item_key),
  check ((status = 'done') = (completed_at is not null))
);
create index improvements_status_idx on gl.improvements (status, updated_at desc);
create index improvements_zone_idx on gl.improvements (zone_id);

create table gl.improvement_events (
  id uuid primary key default gen_random_uuid(),
  improvement_id uuid not null references gl.improvements (id) on delete cascade,
  actor_id uuid references gl.users (id) on delete set null,
  kind text not null check (kind in ('create', 'update', 'status', 'comment', 'attach', 'ref')),
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index improvement_events_imp_idx on gl.improvement_events (improvement_id, at);

create table gl.attachments (
  id uuid primary key default gen_random_uuid(),
  owner_type text not null check (owner_type in ('inspection', 'improvement', 'map')),
  owner_id uuid not null,
  item_key text,
  kind text not null default 'evidence' check (kind in ('evidence', 'before', 'after', 'background')),
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  size int not null check (size > 0),
  width int,
  height int,
  storage_key text not null unique,
  zone_id uuid references gl.zones (id) on delete set null,
  created_by uuid references gl.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index attachments_owner_idx on gl.attachments (owner_type, owner_id);

-- Optional in-database blob store (used by /demo and BLOB_STORE=db). Default production store is the filesystem volume.
create table gl.blobs (
  key text primary key,
  bytes bytea not null,
  created_at timestamptz not null default now()
);

create table gl.reviews (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('plan', 'retro')),
  title text not null check (char_length(title) between 1 and 160),
  period_start date,
  period_end date,
  zone_id uuid references gl.zones (id) on delete set null,
  body jsonb not null default '{}'::jsonb,
  created_by uuid references gl.users (id) on delete set null,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table gl.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references gl.users (id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  link text,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index notifications_user_idx on gl.notifications (user_id, created_at desc);

create table gl.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_role text not null,
  action text not null,
  target_type text,
  target_id text,
  detail jsonb not null default '{}'::jsonb,
  request_id text
);
create index audit_log_at_idx on gl.audit_log (at desc);

-- ---------------------------------------------------------------- devices & integrations
create table gl.kiosk_devices (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  token_hash text not null unique,
  paired_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references gl.users (id) on delete set null
);

create table gl.api_tokens (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  token_hash text not null unique,
  scopes jsonb not null default '["improvement:read"]'::jsonb,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references gl.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table gl.connections (
  kind text primary key check (kind in ('inventory-hub')),
  origin text not null,
  link_origin text,
  token_enc text,
  remote_instance_id uuid,
  status text not null default 'untested' check (status in ('untested', 'connected', 'failed', 'revoked', 'disconnected')),
  last_ok_at timestamptz,
  last_checked_at timestamptz,
  last_error text,
  version int not null default 1,
  updated_by uuid references gl.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table gl.remote_cache (
  kind text not null references gl.connections (kind) on delete cascade,
  key text not null,
  instance_id uuid not null,
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (kind, key)
);

create table gl.zone_links (
  id uuid primary key default gen_random_uuid(),
  zone_id uuid not null references gl.zones (id) on delete cascade,
  instance_id uuid not null,
  location_id text not null check (char_length(location_id) between 1 and 200),
  label text not null default '',
  created_by uuid references gl.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (zone_id, instance_id, location_id)
);

create table gl.improvement_refs (
  id uuid primary key default gen_random_uuid(),
  improvement_id uuid not null references gl.improvements (id) on delete cascade,
  instance_id uuid not null,
  location_id text check (char_length(location_id) between 1 and 200),
  item_id text check (char_length(item_id) between 1 and 200),
  snapshot_id text check (char_length(snapshot_id) between 1 and 200),
  line_id text check (char_length(line_id) between 1 and 200),
  label text not null default '',
  created_by uuid references gl.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (location_id is not null or item_id is not null or (snapshot_id is not null and line_id is not null)),
  check ((snapshot_id is null) = (line_id is null))
);
create index improvement_refs_lookup_idx on gl.improvement_refs (instance_id, location_id, item_id);

-- Used by the improvements policy for the integration role. SECURITY DEFINER avoids a policy cycle
-- (improvements -> improvement_refs -> improvements); the migration owner must be able to bypass RLS.
create function gl.has_external_ref(imp uuid) returns boolean language sql stable security definer set search_path = gl, pg_catalog as
$$ select exists (select 1 from gl.improvement_refs r where r.improvement_id = imp) $$;

create table gl.rate_limits (
  bucket text primary key,
  count int not null,
  reset_at timestamptz not null
);

-- ---------------------------------------------------------------- triggers
do $$
declare t text;
begin
  foreach t in array array['org','users','teams','floor_maps','zones','templates','task_defs','occurrences','inspections','improvements','reviews','connections']
  loop
    execute format('create trigger %I_touch before update on gl.%I for each row execute function gl.touch()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on schema gl from public;
grant usage on schema gl to gl_app;
revoke execute on all functions in schema gl from public;
grant execute on all functions in schema gl to gl_app;

grant select, insert, update, delete on all tables in schema gl to gl_app;
-- immutable / append-only tables
revoke update, delete on gl.template_versions, gl.audit_log, gl.inspection_revisions, gl.improvement_events, gl.occurrence_events from gl_app;
revoke insert, delete on gl.org from gl_app;
revoke truncate on all tables in schema gl from gl_app;

-- ---------------------------------------------------------------- row level security
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'gl'
  loop
    execute format('alter table gl.%I enable row level security', t);
    execute format('alter table gl.%I force row level security', t);
  end loop;
end $$;

-- helper: read for members, write for a role class
create function gl._policies(t text, read_expr text, write_expr text) returns void language plpgsql set search_path = pg_catalog as
$$
begin
  execute format('create policy %I on gl.%I for select to gl_app using (%s)', t || '_read', t, read_expr);
  execute format('create policy %I on gl.%I for insert to gl_app with check (%s)', t || '_ins', t, write_expr);
  execute format('create policy %I on gl.%I for update to gl_app using (%s) with check (%s)', t || '_upd', t, write_expr, write_expr);
  execute format('create policy %I on gl.%I for delete to gl_app using (%s)', t || '_del', t, write_expr);
end $$;

-- configuration: members read, admins write
select gl._policies('org', 'gl.is_member() or gl.ctx_role() in (''kiosk'', ''integration'')', 'gl.is_admin()');
select gl._policies('teams', 'gl.is_member()', 'gl.is_admin()');
select gl._policies('team_members', 'gl.is_member()', 'gl.is_admin()');
select gl._policies('calendar_days', 'gl.is_member()', 'gl.is_staff()');
select gl._policies('floor_maps', 'gl.is_member() or gl.ctx_role() = ''kiosk''', 'gl.is_staff()');
select gl._policies('zones', '(gl.is_member() and gl.can_zone(id)) or gl.ctx_role() = ''kiosk''', 'gl.is_staff()');
select gl._policies('zone_teams', 'gl.is_member()', 'gl.is_admin()');
select gl._policies('templates', 'gl.is_member()', 'gl.is_staff()');
select gl._policies('template_versions', 'gl.is_member()', 'gl.is_staff()');
select gl._policies('task_defs', '(gl.is_member() and gl.can_zone(zone_id)) or gl.ctx_role() = ''kiosk''', 'gl.is_staff()');

-- people: members see the directory; only admins change it; a user may update their own profile row
-- signage devices see names only when the organisation explicitly allows it
create policy users_read on gl.users for select to gl_app
  using (gl.is_member() or (gl.ctx_role() = 'kiosk' and (select o.kiosk_show_names from gl.org o)));
create policy users_ins on gl.users for insert to gl_app with check (gl.is_admin());
create policy users_upd on gl.users for update to gl_app using (gl.is_admin() or id = gl.ctx_user()) with check (gl.is_admin() or id = gl.ctx_user());
create policy users_del on gl.users for delete to gl_app using (gl.is_admin());

-- secrets & machine state: server-internal ("system") only
select gl._policies('credentials', 'gl.ctx_role() = ''system''', 'gl.ctx_role() = ''system''');
select gl._policies('sessions', 'gl.ctx_role() = ''system''', 'gl.ctx_role() = ''system''');
-- admins may issue invite / reset / pairing tokens but can never read token hashes back
select gl._policies('auth_tokens', 'gl.ctx_role() = ''system''', 'gl.is_admin()');
select gl._policies('rate_limits', 'gl.ctx_role() = ''system''', 'gl.ctx_role() = ''system''');
select gl._policies('kiosk_devices', 'gl.is_admin()', 'gl.is_admin()');
select gl._policies('api_tokens', 'gl.is_admin()', 'gl.is_admin()');
-- connection: admins configure it; any member's read may refresh the health columns (guarded by trigger below)
create policy connections_read on gl.connections for select to gl_app using (gl.is_member());
create policy connections_ins on gl.connections for insert to gl_app with check (gl.is_admin());
create policy connections_upd on gl.connections for update to gl_app using (gl.is_member()) with check (gl.is_member());
create policy connections_del on gl.connections for delete to gl_app using (gl.is_admin());
select gl._policies('remote_cache', 'gl.is_member()', 'gl.is_member()');
select gl._policies('blobs', 'gl.is_member()', 'gl.can_write()');

-- operational data: scoped by zone visibility
select gl._policies('occurrences',
  '(gl.is_member() and exists (select 1 from gl.task_defs d where d.id = task_def_id) and (published or gl.is_staff())) or gl.ctx_role() = ''kiosk''',
  'gl.can_write() and exists (select 1 from gl.task_defs d where d.id = task_def_id)');
select gl._policies('occurrence_assignees',
  'exists (select 1 from gl.occurrences o where o.id = occurrence_id)',
  'gl.can_write() and exists (select 1 from gl.occurrences o where o.id = occurrence_id)');
select gl._policies('occurrence_events',
  'gl.is_member() and exists (select 1 from gl.occurrences o where o.id = occurrence_id)',
  'gl.can_write() and exists (select 1 from gl.occurrences o where o.id = occurrence_id)');
select gl._policies('inspections',
  '(gl.is_member() and gl.can_zone(zone_id)) or gl.ctx_role() = ''kiosk''',
  'gl.can_write() and gl.can_zone(zone_id)');
-- child rows of an inspection carry free text: members only (never the signage or integration contexts)
select gl._policies('inspection_answers',
  'gl.is_member() and exists (select 1 from gl.inspections i where i.id = inspection_id)',
  'gl.can_write() and exists (select 1 from gl.inspections i where i.id = inspection_id)');
select gl._policies('inspection_revisions',
  'gl.is_member() and exists (select 1 from gl.inspections i where i.id = inspection_id)',
  'gl.can_write() and exists (select 1 from gl.inspections i where i.id = inspection_id)');
select gl._policies('improvements',
  '(gl.is_member() and gl.can_zone(zone_id)) or gl.ctx_role() = ''kiosk''
    or (gl.ctx_role() = ''integration'' and share_title
        and gl.has_external_ref(id))',
  'gl.can_write() and gl.can_zone(zone_id)');
select gl._policies('improvement_events',
  'gl.is_member() and exists (select 1 from gl.improvements i where i.id = improvement_id)',
  'gl.can_write() and exists (select 1 from gl.improvements i where i.id = improvement_id)');
select gl._policies('improvement_refs',
  -- the integration context sees only the references of improvements it may see (shared title + referenced)
  'gl.ctx_role() in (''system'', ''admin'', ''leader'', ''worker'', ''viewer'', ''integration'')
     and exists (select 1 from gl.improvements i where i.id = improvement_id)',
  'gl.can_write() and exists (select 1 from gl.improvements i where i.id = improvement_id)');
select gl._policies('zone_links',
  'gl.is_member() and exists (select 1 from gl.zones z where z.id = zone_id)',
  'gl.is_staff()');
select gl._policies('attachments', 'gl.is_member() and gl.can_zone(zone_id)', 'gl.can_write() and gl.can_zone(zone_id)');
select gl._policies('reviews', 'gl.is_member() and gl.can_zone(zone_id)', 'gl.is_staff()');

-- notifications: own rows; anyone who can write may notify
create policy notifications_read on gl.notifications for select to gl_app using (user_id = gl.ctx_user() or gl.ctx_role() = 'system');
create policy notifications_ins on gl.notifications for insert to gl_app with check (gl.can_write());
create policy notifications_upd on gl.notifications for update to gl_app using (user_id = gl.ctx_user()) with check (user_id = gl.ctx_user());
create policy notifications_del on gl.notifications for delete to gl_app using (user_id = gl.ctx_user() or gl.ctx_role() = 'system');

-- audit: append for every authenticated context, read for admins
create policy audit_ins on gl.audit_log for insert to gl_app with check (gl.ctx_role() <> 'none');
create policy audit_read on gl.audit_log for select to gl_app using (gl.is_admin());

drop function gl._policies(text, text, text);

-- A member may edit their own profile, but never their own role / status / login.
create function gl.users_guard() returns trigger language plpgsql set search_path = pg_catalog as
$$
begin
  if not gl.is_admin() and (new.role, new.status, lower(new.login)) is distinct from (old.role, old.status, lower(old.login)) then
    raise exception 'only admins may change role, status or login' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger users_guard before update on gl.users for each row execute function gl.users_guard();

-- Members cannot read each other's notifications, so de-duplicated delivery goes through this definer function.
create function gl.notify(p_user uuid, p_kind text, p_payload jsonb, p_link text, p_dedupe text) returns void
language plpgsql security definer set search_path = gl, pg_catalog as
$$
begin
  if not gl.can_write() then
    raise exception 'not allowed to notify' using errcode = '42501';
  end if;
  insert into gl.notifications (user_id, kind, payload, link, dedupe_key)
  values (p_user, p_kind, p_payload, p_link, p_dedupe)
  on conflict (user_id, dedupe_key) do nothing;
end $$;

-- Admins issue one-time links but cannot read token rows (hashes), so they cannot delete them with a WHERE either:
-- a DELETE only touches rows the SELECT policy shows. Revoking a user's outstanding links therefore goes through
-- this definer function. Without it "reissue" would leave the old (possibly leaked) link valid.
create function gl.revoke_user_tokens(p_user uuid) returns int
language plpgsql security definer set search_path = gl, pg_catalog as
$$
declare n int;
begin
  if not gl.is_admin() then
    raise exception 'only admins may revoke links' using errcode = '42501';
  end if;
  delete from gl.auth_tokens where user_id = p_user and kind in ('invite', 'reset');
  get diagnostics n = row_count;
  return n;
end $$;

-- Same reason for expired signage pairing codes.
create function gl.purge_expired_pairing_codes() returns void
language plpgsql security definer set search_path = gl, pg_catalog as
$$
begin
  if not gl.is_admin() then
    raise exception 'only admins may manage pairing codes' using errcode = '42501';
  end if;
  delete from gl.auth_tokens where kind = 'kiosk_pair' and (expires_at < now() or used_at is not null);
end $$;

-- Non-admins may only refresh the health columns of a connection, never its destination or token.
create function gl.connections_guard() returns trigger language plpgsql set search_path = pg_catalog as
$$
begin
  if not gl.is_admin() and (new.origin, new.link_origin, new.token_enc, new.remote_instance_id)
       is distinct from (old.origin, old.link_origin, old.token_enc, old.remote_instance_id) then
    raise exception 'only admins may change a connection' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger connections_guard before update on gl.connections for each row execute function gl.connections_guard();

-- The last active admin can never be removed, disabled or demoted.
create function gl.users_keep_admin() returns trigger language plpgsql set search_path = gl, pg_catalog as
$$
begin
  if old.role = 'admin' and old.status = 'active'
     and (tg_op = 'DELETE' or new.role <> 'admin' or new.status <> 'active') then
    -- Serialise admin removals: two admins demoting each other at the same moment must not both succeed.
    perform pg_advisory_xact_lock(74100002);
    if not exists (select 1 from gl.users u where u.role = 'admin' and u.status = 'active' and u.id <> old.id) then
      raise exception 'the last active admin cannot be removed' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger users_keep_admin before update or delete on gl.users for each row execute function gl.users_keep_admin();

revoke execute on all functions in schema gl from public;
grant execute on all functions in schema gl to gl_app;
`;
