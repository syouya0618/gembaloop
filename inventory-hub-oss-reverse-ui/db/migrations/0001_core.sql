-- Inventory Hub OSS — core schema (migration 0001)
--
-- Design summary (see docs/architecture/database.md):
--   * Everything lives in the dedicated schema "ih" (never exposed by default REST layers).
--   * The web app never runs queries as the schema owner. Every request transaction runs
--       SET LOCAL ROLE ih_app
--     and passes the caller's session token in the GUC "ih.session_token".
--     Row Level Security policies resolve the caller from that token through
--     ih_current_user_id() / ih_current_role(), so the database itself checks that the
--     session is valid, not revoked, not expired and that the user is active.
--   * Business invariants that must never be bypassed by application bugs
--     (state transitions, locked sessions, immutable exports, append-only audit log)
--     are enforced by triggers.
--   * Maintenance tools (migrations, backup/restore, CLI recovery) connect as the owner.

-- ---------------------------------------------------------------------------
-- Roles and schema
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ih_app') THEN
    CREATE ROLE ih_app NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

-- The connecting (owner) role must be able to "SET ROLE ih_app".
GRANT ih_app TO CURRENT_USER;

CREATE SCHEMA IF NOT EXISTS ih;
REVOKE ALL ON SCHEMA ih FROM PUBLIC;
GRANT USAGE ON SCHEMA ih TO ih_app;

SET search_path = ih, pg_catalog;

-- Functions are executable by PUBLIC by default in PostgreSQL. Turn that off for this schema.
ALTER DEFAULT PRIVILEGES IN SCHEMA ih REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Workspace (single organisation per installation)
-- ---------------------------------------------------------------------------
CREATE TABLE workspace (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name text NOT NULL DEFAULT 'Inventory Hub' CHECK (char_length(name) BETWEEN 1 AND 80 AND name = btrim(name)),
  default_locale text NOT NULL DEFAULT 'en' CHECK (default_locale IN ('ja', 'en')),
  retention_days integer NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 1 AND 3650),
  custom_fields jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(custom_fields) = 'array' AND jsonb_array_length(custom_fields) <= 5),
  setup_completed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO workspace (id) VALUES (1);

-- ---------------------------------------------------------------------------
-- Users, sessions, invitations, password resets, first-run setup
-- ---------------------------------------------------------------------------
CREATE TABLE app_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  login_id text NOT NULL CHECK (login_id ~ '^[a-z0-9][a-z0-9._@+-]{2,63}$'),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60 AND display_name = btrim(display_name)),
  role text NOT NULL CHECK (role IN ('admin', 'worker', 'viewer')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  password_hash text NOT NULL CHECK (char_length(password_hash) BETWEEN 20 AND 400),
  locale text CHECK (locale IN ('ja', 'en')),
  theme text CHECK (theme IN ('light', 'dark', 'system')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX app_users_login_id_key ON app_users (login_id);

CREATE TABLE auth_sessions (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  user_id uuid NOT NULL REFERENCES app_users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  user_agent text CHECK (char_length(user_agent) <= 200)
);
CREATE INDEX auth_sessions_user_idx ON auth_sessions (user_id);

CREATE TABLE login_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  login_id text NOT NULL,
  succeeded boolean NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_lookup_idx ON login_attempts (login_id, attempted_at DESC);

CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  login_id text NOT NULL CHECK (login_id ~ '^[a-z0-9][a-z0-9._@+-]{2,63}$'),
  display_name text CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 60),
  role text NOT NULL CHECK (role IN ('admin', 'worker', 'viewer')),
  created_by uuid NOT NULL REFERENCES app_users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_user_id uuid REFERENCES app_users (id),
  revoked_at timestamptz
);

CREATE TABLE password_resets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  user_id uuid NOT NULL REFERENCES app_users (id) ON DELETE CASCADE,
  created_by uuid REFERENCES app_users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz
);

CREATE TABLE setup_state (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  code_hash bytea CHECK (code_hash IS NULL OR octet_length(code_hash) = 32),
  code_expires_at timestamptz,
  failed_attempts integer NOT NULL DEFAULT 0,
  consumed_at timestamptz
);
INSERT INTO setup_state (id) VALUES (1);

-- ---------------------------------------------------------------------------
-- Master data
-- ---------------------------------------------------------------------------
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60 AND name = btrim(name)),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX categories_name_key ON categories (lower(name));

CREATE TABLE locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60 AND name = btrim(name)),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX locations_name_key ON locations (lower(name));

CREATE TABLE units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 20 AND name = btrim(name)),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX units_name_key ON units (lower(name));

-- Normalised key for SKU comparison: NFKC, trimmed, upper-case.
-- (The application uses the identical rule: domain/sku.ts)
CREATE FUNCTION sku_key_of(p_sku text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = ih, pg_catalog
AS $$ SELECT upper(btrim(normalize(p_sku, NFKC))) $$;

CREATE TABLE items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL CHECK (char_length(sku) BETWEEN 1 AND 64 AND sku = btrim(sku)),
  sku_key text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name)),
  unit text NOT NULL CHECK (char_length(unit) BETWEEN 1 AND 20),
  category_id uuid REFERENCES categories (id),
  location_id uuid REFERENCES locations (id),
  barcode text CHECK (barcode IS NULL OR (char_length(barcode) BETWEEN 1 AND 64 AND barcode = btrim(barcode))),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX items_sku_key_key ON items (sku_key);
CREATE INDEX items_barcode_idx ON items (barcode) WHERE barcode IS NOT NULL;
CREATE INDEX items_active_sort_idx ON items (is_active, sort_order, sku_key);

-- ---------------------------------------------------------------------------
-- Count sessions (棚卸し回) and lines (明細)
-- ---------------------------------------------------------------------------
CREATE TABLE count_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80 AND name = btrim(name)),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'exported')),
  due_date date,
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  created_by uuid NOT NULL REFERENCES app_users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by uuid REFERENCES app_users (id),
  exported_at timestamptz,
  exported_by uuid REFERENCES app_users (id),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES app_users (id),
  delete_reason text CHECK (delete_reason IS NULL OR char_length(delete_reason) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
CREATE INDEX count_sessions_live_idx ON count_sessions (created_at DESC) WHERE deleted_at IS NULL;

-- Cheap change counter polled by clients for near-real-time updates.
CREATE TABLE session_revisions (
  session_id uuid PRIMARY KEY REFERENCES count_sessions (id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE count_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES count_sessions (id) ON DELETE CASCADE,
  item_id uuid REFERENCES items (id) ON DELETE SET NULL,
  sku text NOT NULL CHECK (char_length(sku) BETWEEN 1 AND 64 AND sku = btrim(sku)),
  sku_key text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120 AND name = btrim(name)),
  category text CHECK (category IS NULL OR char_length(category) BETWEEN 1 AND 60),
  location text CHECK (location IS NULL OR char_length(location) BETWEEN 1 AND 60),
  unit text NOT NULL CHECK (char_length(unit) BETWEEN 1 AND 20),
  -- NULL means "not counted yet". 0 means "counted, nothing there". Never conflate them.
  quantity integer CHECK (quantity IS NULL OR quantity BETWEEN 0 AND 999999999),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  extra jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(extra) = 'object' AND pg_column_size(extra) <= 4096),
  origin text NOT NULL DEFAULT 'manual' CHECK (origin IN ('planned', 'manual', 'import')),
  client_request_id uuid,
  created_by uuid NOT NULL REFERENCES app_users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  counted_by uuid REFERENCES app_users (id),
  counted_at timestamptz,
  updated_by uuid REFERENCES app_users (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES app_users (id),
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
-- Idempotent create: a retried request with the same client_request_id never creates a second line.
CREATE UNIQUE INDEX count_lines_request_key ON count_lines (session_id, client_request_id) WHERE client_request_id IS NOT NULL;
CREATE INDEX count_lines_session_sku_idx ON count_lines (session_id, sku_key) WHERE deleted_at IS NULL;
CREATE INDEX count_lines_session_updated_idx ON count_lines (session_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX count_lines_session_deleted_idx ON count_lines (session_id, deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE duplicate_reviews (
  session_id uuid NOT NULL REFERENCES count_sessions (id) ON DELETE CASCADE,
  sku_key text NOT NULL,
  signature text NOT NULL CHECK (char_length(signature) = 64),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  reviewed_by uuid NOT NULL REFERENCES app_users (id),
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, sku_key)
);

-- Export snapshots are immutable. "Re-export" always renders the stored snapshot again.
CREATE TABLE export_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES count_sessions (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('final', 'draft')),
  schema_version integer NOT NULL CHECK (schema_version >= 1),
  row_count integer NOT NULL CHECK (row_count >= 0),
  snapshot jsonb NOT NULL,
  snapshot_sha256 text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL REFERENCES app_users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX export_records_one_final ON export_records (session_id) WHERE kind = 'final';
CREATE INDEX export_records_session_idx ON export_records (session_id, created_at DESC);

CREATE TABLE import_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('items', 'lines')),
  session_id uuid REFERENCES count_sessions (id) ON DELETE SET NULL,
  file_name text CHECK (file_name IS NULL OR char_length(file_name) <= 200),
  total_rows integer NOT NULL,
  inserted_rows integer NOT NULL,
  updated_rows integer NOT NULL,
  skipped_rows integer NOT NULL,
  options jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES app_users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Audit log: append-only, hash chained (tamper evident)
-- ---------------------------------------------------------------------------
CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  chain_seq bigint NOT NULL UNIQUE,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id uuid,
  actor_label text CHECK (actor_label IS NULL OR char_length(actor_label) <= 80),
  actor_role text,
  action text NOT NULL CHECK (action ~ '^[a-z_]+\.[a-z_]+$'),
  target_type text CHECK (target_type IS NULL OR char_length(target_type) <= 40),
  target_id text CHECK (target_id IS NULL OR char_length(target_id) <= 80),
  session_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object' AND pg_column_size(details) <= 16384),
  request_id text CHECK (request_id IS NULL OR char_length(request_id) <= 80),
  prev_hash bytea,
  hash bytea NOT NULL CHECK (octet_length(hash) = 32)
);
CREATE INDEX audit_events_time_idx ON audit_events (occurred_at DESC);
CREATE INDEX audit_events_session_idx ON audit_events (session_id, occurred_at DESC) WHERE session_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Request context helpers
-- ---------------------------------------------------------------------------
-- True while a web request is being served: the runtime always starts its transactions with
-- "SET LOCAL ROLE ih_app". The "role" setting keeps that value even inside SECURITY DEFINER
-- functions (where current_user temporarily becomes the owner), so this is the reliable test.
CREATE FUNCTION in_app_context() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = ih, pg_catalog
AS $$
  SELECT coalesce(current_setting('role', true), 'none') = 'ih_app'
$$;

-- Maintenance mode (restore of a backup) relaxes the business triggers. It can only be entered
-- by a connection that is NOT in app context and whose login role owns the "ih" schema.
-- A dedicated runtime login role (member of ih_app, not owner) can therefore never use it.
CREATE FUNCTION in_maintenance() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = ih, pg_catalog
AS $$
  SELECT current_setting('ih.maintenance', true) = 'on'
     AND NOT in_app_context()
     AND pg_has_role(session_user, (SELECT n.nspowner FROM pg_namespace n WHERE n.nspname = 'ih'), 'MEMBER')
$$;

CREATE FUNCTION ih_current_user_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  SELECT s.user_id
    FROM auth_sessions s
    JOIN app_users u ON u.id = s.user_id
   WHERE s.token_hash = sha256(convert_to(nullif(current_setting('ih.session_token', true), ''), 'UTF8'))
     AND s.revoked_at IS NULL
     AND s.expires_at > now()
     AND u.status = 'active'
$$;

CREATE FUNCTION ih_current_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  SELECT u.role
    FROM auth_sessions s
    JOIN app_users u ON u.id = s.user_id
   WHERE s.token_hash = sha256(convert_to(nullif(current_setting('ih.session_token', true), ''), 'UTF8'))
     AND s.revoked_at IS NULL
     AND s.expires_at > now()
     AND u.status = 'active'
$$;

-- Raise a business-rule violation with a stable machine readable code in the message.
CREATE FUNCTION raise_rule(p_code text) RETURNS void
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'IH_RULE:%', p_code USING ERRCODE = 'P0001';
END
$$;

-- Helpers are called from trigger bodies that run as ih_app, so ih_app needs EXECUTE on them.
GRANT EXECUTE ON FUNCTION ih_current_user_id() TO ih_app;
GRANT EXECUTE ON FUNCTION ih_current_role() TO ih_app;
GRANT EXECUTE ON FUNCTION sku_key_of(text) TO ih_app;
GRANT EXECUTE ON FUNCTION in_app_context() TO ih_app;
GRANT EXECUTE ON FUNCTION in_maintenance() TO ih_app;
GRANT EXECUTE ON FUNCTION raise_rule(text) TO ih_app;

-- ---------------------------------------------------------------------------
-- Audit writer (the only way the app role can append to the audit log)
-- ---------------------------------------------------------------------------
CREATE FUNCTION audit_chain_payload(e audit_events) RETURNS bytea
LANGUAGE sql IMMUTABLE
SET search_path = ih, pg_catalog
AS $$
  SELECT convert_to(
    concat_ws('|',
      e.chain_seq::text,
      to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
      coalesce(e.actor_id::text, ''),
      coalesce(e.actor_label, ''),
      coalesce(e.actor_role, ''),
      e.action,
      coalesce(e.target_type, ''),
      coalesce(e.target_id, ''),
      coalesce(e.session_id::text, ''),
      e.details::text,
      coalesce(e.request_id, '')
    ), 'UTF8')
$$;

CREATE FUNCTION audit_events_chain() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v_prev bytea;
  v_seq bigint;
BEGIN
  IF in_maintenance() THEN
    -- Restore keeps the original chain values; verify_audit_chain() checks them afterwards.
    RETURN NEW;
  END IF;
  -- Serialise appends so the chain order equals commit order.
  PERFORM pg_advisory_xact_lock(724100317);
  SELECT a.hash, a.chain_seq INTO v_prev, v_seq FROM audit_events a ORDER BY a.chain_seq DESC LIMIT 1;
  NEW.chain_seq := coalesce(v_seq, 0) + 1;
  NEW.occurred_at := clock_timestamp();
  NEW.prev_hash := v_prev;
  NEW.hash := sha256(coalesce(v_prev, '\x'::bytea) || audit_chain_payload(NEW));
  RETURN NEW;
END
$$;

CREATE FUNCTION audit_events_block_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'IH_RULE:audit_append_only' USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_events_chain_trg BEFORE INSERT ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_chain();
CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_block_change();
CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_block_change();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_events_block_change();

CREATE FUNCTION ih_audit(
  p_action text,
  p_target_type text,
  p_target_id text,
  p_session_id uuid,
  p_details jsonb,
  p_actor_label text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v_uid uuid := ih_current_user_id();
  v_label text;
  v_role text;
  v_details jsonb := coalesce(p_details, '{}'::jsonb);
BEGIN
  -- Secrets must never reach the audit log.
  IF jsonb_path_exists(v_details, 'lax $.** ? (@.type() == "object").keyvalue() ? (@.key like_regex "password|token|secret|hash|cookie" flag "i")') THEN
    PERFORM raise_rule('audit_secret_key');
  END IF;
  IF v_uid IS NOT NULL THEN
    SELECT u.display_name, u.role INTO v_label, v_role FROM app_users u WHERE u.id = v_uid;
  ELSE
    v_label := left(coalesce(p_actor_label, 'anonymous'), 80);
  END IF;
  INSERT INTO audit_events (chain_seq, actor_id, actor_label, actor_role, action, target_type, target_id, session_id, details, request_id, hash)
  VALUES (0, v_uid, v_label, v_role, p_action, p_target_type, p_target_id, p_session_id, v_details,
          nullif(left(current_setting('ih.request_id', true), 80), ''), '\x0000000000000000000000000000000000000000000000000000000000000000'::bytea);
END
$$;
GRANT EXECUTE ON FUNCTION ih_audit(text, text, text, uuid, jsonb, text) TO ih_app;

-- Returns the first chain_seq whose hash does not verify, or NULL when the whole chain is intact.
CREATE FUNCTION verify_audit_chain() RETURNS TABLE (checked bigint, first_broken_seq bigint)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
DECLARE
  r audit_events;
  v_prev bytea := NULL;
  v_count bigint := 0;
  v_expected_seq bigint := 1;
BEGIN
  IF NOT in_maintenance() AND coalesce(ih_current_role(), '') <> 'admin' AND in_app_context() THEN
    PERFORM raise_rule('forbidden');
  END IF;
  FOR r IN SELECT * FROM audit_events ORDER BY chain_seq LOOP
    v_count := v_count + 1;
    IF r.chain_seq <> v_expected_seq
       OR r.prev_hash IS DISTINCT FROM v_prev
       OR r.hash <> sha256(coalesce(v_prev, '\x'::bytea) || audit_chain_payload(r)) THEN
      checked := v_count;
      first_broken_seq := r.chain_seq;
      RETURN NEXT;
      RETURN;
    END IF;
    v_prev := r.hash;
    v_expected_seq := v_expected_seq + 1;
  END LOOP;
  checked := v_count;
  first_broken_seq := NULL;
  RETURN NEXT;
END
$$;
GRANT EXECUTE ON FUNCTION verify_audit_chain() TO ih_app;

-- ---------------------------------------------------------------------------
-- Generic helpers for version / timestamps
-- ---------------------------------------------------------------------------
CREATE FUNCTION touch_versioned() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
BEGIN
  IF in_maintenance() THEN
    RETURN NEW;
  END IF;
  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    PERFORM raise_rule('immutable_column');
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER categories_touch BEFORE UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION touch_versioned();
CREATE TRIGGER locations_touch BEFORE UPDATE ON locations FOR EACH ROW EXECUTE FUNCTION touch_versioned();
CREATE TRIGGER units_touch BEFORE UPDATE ON units FOR EACH ROW EXECUTE FUNCTION touch_versioned();
CREATE TRIGGER items_touch BEFORE UPDATE ON items FOR EACH ROW EXECUTE FUNCTION touch_versioned();

CREATE FUNCTION workspace_touch() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
BEGIN
  IF in_maintenance() THEN
    RETURN NEW;
  END IF;
  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER workspace_touch_trg BEFORE UPDATE ON workspace FOR EACH ROW EXECUTE FUNCTION workspace_touch();

CREATE FUNCTION items_sku_key() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
BEGIN
  NEW.sku_key := sku_key_of(NEW.sku);
  RETURN NEW;
END
$$;
CREATE TRIGGER items_sku_key_trg BEFORE INSERT OR UPDATE ON items FOR EACH ROW EXECUTE FUNCTION items_sku_key();

-- ---------------------------------------------------------------------------
-- Users: role/status changes and last-admin protection
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_users_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v_role text := ih_current_role();
  v_uid uuid := ih_current_user_id();
BEGIN
  IF in_maintenance() THEN
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at OR NEW.login_id <> OLD.login_id THEN
    PERFORM raise_rule('immutable_column');
  END IF;
  IF in_app_context() THEN
    IF v_role IS DISTINCT FROM 'admin' THEN
      IF NEW.role <> OLD.role OR NEW.status <> OLD.status THEN
        PERFORM raise_rule('forbidden');
      END IF;
    ELSIF OLD.id = v_uid AND (NEW.role <> OLD.role OR NEW.status <> OLD.status) THEN
      -- An admin cannot demote or disable themselves (prevents accidental lock-out).
      PERFORM raise_rule('self_role_change');
    END IF;
  END IF;
  IF OLD.role = 'admin' AND OLD.status = 'active' AND (NEW.role <> 'admin' OR NEW.status <> 'active') THEN
    IF NOT EXISTS (SELECT 1 FROM app_users u WHERE u.role = 'admin' AND u.status = 'active' AND u.id <> OLD.id) THEN
      PERFORM raise_rule('last_admin');
    END IF;
  END IF;
  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER app_users_guard_trg BEFORE UPDATE ON app_users FOR EACH ROW EXECUTE FUNCTION app_users_guard();

-- Disabling a user or changing a password revokes their sessions.
CREATE FUNCTION app_users_after_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
BEGIN
  IF NEW.status = 'disabled' AND OLD.status <> 'disabled' THEN
    UPDATE auth_sessions SET revoked_at = now() WHERE user_id = NEW.id AND revoked_at IS NULL;
  ELSIF NEW.password_hash <> OLD.password_hash THEN
    UPDATE auth_sessions
       SET revoked_at = now()
     WHERE user_id = NEW.id AND revoked_at IS NULL
       AND token_hash IS DISTINCT FROM sha256(convert_to(nullif(current_setting('ih.session_token', true), ''), 'UTF8'));
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER app_users_after_update_trg AFTER UPDATE ON app_users FOR EACH ROW EXECUTE FUNCTION app_users_after_update();

-- ---------------------------------------------------------------------------
-- Count sessions: state machine
--   active --close--> closed --export(final)--> exported (terminal, immutable)
--   closed --reopen--> active
--   any --soft delete--> deleted (restore within workspace.retention_days)
-- ---------------------------------------------------------------------------
CREATE FUNCTION count_sessions_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v_uid uuid := ih_current_user_id();
  v_retention integer;
BEGIN
  IF in_maintenance() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'active' OR NEW.deleted_at IS NOT NULL THEN
      PERFORM raise_rule('invalid_status');
    END IF;
    IF in_app_context() AND NEW.created_by IS DISTINCT FROM v_uid THEN
      PERFORM raise_rule('forbidden');
    END IF;
    NEW.created_at := now();
    NEW.updated_at := now();
    NEW.version := 1;
    RETURN NEW;
  END IF;

  IF NEW.id <> OLD.id OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    PERFORM raise_rule('immutable_column');
  END IF;

  -- Deleted sessions: the only allowed change is restoring them.
  IF OLD.deleted_at IS NOT NULL THEN
    IF NEW.deleted_at IS NOT NULL THEN
      PERFORM raise_rule('session_deleted');
    END IF;
    SELECT w.retention_days INTO v_retention FROM workspace w WHERE w.id = 1;
    IF OLD.deleted_at < now() - make_interval(days => v_retention) THEN
      PERFORM raise_rule('retention_expired');
    END IF;
    IF NEW.status <> OLD.status OR NEW.name <> OLD.name OR NEW.due_date IS DISTINCT FROM OLD.due_date
       OR NEW.note IS DISTINCT FROM OLD.note THEN
      PERFORM raise_rule('session_deleted');
    END IF;
    NEW.deleted_by := NULL;
    NEW.delete_reason := NULL;
    NEW.version := OLD.version + 1;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- Soft delete: allowed from any status, nothing else may change in the same statement.
  IF NEW.deleted_at IS NOT NULL THEN
    IF NEW.status <> OLD.status OR NEW.name <> OLD.name OR NEW.due_date IS DISTINCT FROM OLD.due_date
       OR NEW.note IS DISTINCT FROM OLD.note THEN
      PERFORM raise_rule('invalid_status');
    END IF;
    NEW.deleted_at := now();
    NEW.deleted_by := coalesce(v_uid, NEW.deleted_by);
    NEW.version := OLD.version + 1;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF OLD.status = 'exported' THEN
    -- Exported sessions are final. Nothing about them can change (except soft delete above).
    PERFORM raise_rule('session_locked');
  END IF;

  IF NEW.status <> OLD.status THEN
    IF OLD.status = 'active' AND NEW.status = 'closed' THEN
      NEW.closed_at := now();
      NEW.closed_by := coalesce(v_uid, NEW.closed_by);
    ELSIF OLD.status = 'closed' AND NEW.status = 'active' THEN
      NEW.closed_at := NULL;
      NEW.closed_by := NULL;
    ELSIF OLD.status = 'closed' AND NEW.status = 'exported' THEN
      IF NOT EXISTS (SELECT 1 FROM export_records e WHERE e.session_id = NEW.id AND e.kind = 'final') THEN
        PERFORM raise_rule('export_missing');
      END IF;
      NEW.exported_at := now();
      NEW.exported_by := coalesce(v_uid, NEW.exported_by);
    ELSE
      PERFORM raise_rule('invalid_transition');
    END IF;
  END IF;

  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER count_sessions_guard_trg BEFORE INSERT OR UPDATE ON count_sessions
  FOR EACH ROW EXECUTE FUNCTION count_sessions_guard();

CREATE FUNCTION count_sessions_after_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
BEGIN
  INSERT INTO session_revisions (session_id, revision) VALUES (NEW.id, 0) ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$$;
CREATE TRIGGER count_sessions_after_insert_trg AFTER INSERT ON count_sessions
  FOR EACH ROW EXECUTE FUNCTION count_sessions_after_insert();

CREATE FUNCTION bump_session_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v_session uuid := coalesce(NEW.session_id, OLD.session_id);
BEGIN
  UPDATE session_revisions SET revision = revision + 1, changed_at = now() WHERE session_id = v_session;
  RETURN NULL;
END
$$;

CREATE FUNCTION bump_session_revision_self() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
BEGIN
  UPDATE session_revisions SET revision = revision + 1, changed_at = now() WHERE session_id = NEW.id;
  RETURN NULL;
END
$$;
CREATE TRIGGER count_sessions_revision_trg AFTER UPDATE ON count_sessions
  FOR EACH ROW EXECUTE FUNCTION bump_session_revision_self();

-- ---------------------------------------------------------------------------
-- Count lines: who may change what, and when
-- ---------------------------------------------------------------------------
CREATE FUNCTION count_lines_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v_role text := ih_current_role();
  v_uid uuid := ih_current_user_id();
  v_status text;
  v_deleted timestamptz;
BEGIN
  NEW.sku_key := sku_key_of(NEW.sku);
  IF in_maintenance() THEN
    RETURN NEW;
  END IF;

  SELECT s.status, s.deleted_at INTO v_status, v_deleted FROM count_sessions s WHERE s.id = NEW.session_id;
  IF v_status IS NULL THEN
    PERFORM raise_rule('session_not_found');
  END IF;
  IF v_deleted IS NOT NULL THEN
    PERFORM raise_rule('session_deleted');
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_status <> 'active' THEN
      PERFORM raise_rule('session_not_editable');
    END IF;
    IF in_app_context() AND (v_role NOT IN ('admin', 'worker') OR v_role IS NULL) THEN
      PERFORM raise_rule('forbidden');
    END IF;
    IF in_app_context() THEN
      NEW.created_by := v_uid;
    END IF;
    NEW.created_at := now();
    NEW.updated_at := now();
    NEW.updated_by := NEW.created_by;
    NEW.version := 1;
    NEW.deleted_at := NULL;
    NEW.deleted_by := NULL;
    IF NEW.quantity IS NOT NULL THEN
      NEW.counted_by := NEW.created_by;
      NEW.counted_at := now();
    ELSE
      NEW.counted_by := NULL;
      NEW.counted_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.id <> OLD.id OR NEW.session_id <> OLD.session_id OR NEW.created_by <> OLD.created_by
     OR NEW.created_at <> OLD.created_at OR NEW.origin <> OLD.origin
     OR NEW.client_request_id IS DISTINCT FROM OLD.client_request_id THEN
    PERFORM raise_rule('immutable_column');
  END IF;

  IF v_status = 'exported' THEN
    PERFORM raise_rule('session_locked');
  END IF;
  IF in_app_context() THEN
    IF v_role IS NULL OR v_role NOT IN ('admin', 'worker') THEN
      PERFORM raise_rule('forbidden');
    END IF;
    IF v_status = 'closed' AND v_role <> 'admin' THEN
      PERFORM raise_rule('session_not_editable');
    END IF;
  END IF;

  IF OLD.deleted_at IS NOT NULL THEN
    IF NEW.deleted_at IS NOT NULL THEN
      -- A deleted line cannot be edited; restore it first.
      PERFORM raise_rule('line_deleted');
    END IF;
    -- Restore: workers may restore only lines they deleted themselves.
    IF in_app_context() AND v_role = 'worker' AND OLD.deleted_by IS DISTINCT FROM v_uid THEN
      PERFORM raise_rule('not_owner');
    END IF;
    NEW.deleted_by := NULL;
    IF NEW.sku <> OLD.sku OR NEW.name <> OLD.name OR NEW.quantity IS DISTINCT FROM OLD.quantity
       OR NEW.unit <> OLD.unit OR NEW.location IS DISTINCT FROM OLD.location
       OR NEW.category IS DISTINCT FROM OLD.category OR NEW.note IS DISTINCT FROM OLD.note
       OR NEW.extra <> OLD.extra THEN
      PERFORM raise_rule('line_deleted');
    END IF;
  ELSIF NEW.deleted_at IS NOT NULL THEN
    -- Soft delete: no other change in the same statement.
    IF NEW.sku <> OLD.sku OR NEW.name <> OLD.name OR NEW.quantity IS DISTINCT FROM OLD.quantity
       OR NEW.unit <> OLD.unit OR NEW.location IS DISTINCT FROM OLD.location
       OR NEW.category IS DISTINCT FROM OLD.category OR NEW.note IS DISTINCT FROM OLD.note
       OR NEW.extra <> OLD.extra THEN
      PERFORM raise_rule('invalid_change');
    END IF;
    NEW.deleted_at := now();
    NEW.deleted_by := coalesce(v_uid, NEW.deleted_by);
  END IF;

  IF NEW.quantity IS DISTINCT FROM OLD.quantity THEN
    IF NEW.quantity IS NULL THEN
      NEW.counted_by := NULL;
      NEW.counted_at := NULL;
    ELSE
      NEW.counted_by := coalesce(v_uid, NEW.counted_by);
      NEW.counted_at := now();
    END IF;
  ELSE
    NEW.counted_by := OLD.counted_by;
    NEW.counted_at := OLD.counted_at;
  END IF;

  NEW.updated_by := coalesce(v_uid, NEW.updated_by);
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;
CREATE TRIGGER count_lines_guard_trg BEFORE INSERT OR UPDATE ON count_lines
  FOR EACH ROW EXECUTE FUNCTION count_lines_guard();
CREATE TRIGGER count_lines_revision_trg AFTER INSERT OR UPDATE OR DELETE ON count_lines
  FOR EACH ROW EXECUTE FUNCTION bump_session_revision();

-- Duplicate reviews follow the same editability rules as lines.
CREATE FUNCTION duplicate_reviews_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v_role text := ih_current_role();
  v_status text;
  v_deleted timestamptz;
BEGIN
  IF in_maintenance() THEN
    RETURN NEW;
  END IF;
  SELECT s.status, s.deleted_at INTO v_status, v_deleted FROM count_sessions s WHERE s.id = NEW.session_id;
  IF v_deleted IS NOT NULL THEN
    PERFORM raise_rule('session_deleted');
  END IF;
  IF v_status = 'exported' THEN
    PERFORM raise_rule('session_locked');
  END IF;
  IF in_app_context() THEN
    IF v_role IS NULL OR v_role NOT IN ('admin', 'worker') THEN
      PERFORM raise_rule('forbidden');
    END IF;
    IF v_status = 'closed' AND v_role <> 'admin' THEN
      PERFORM raise_rule('session_not_editable');
    END IF;
    NEW.reviewed_by := ih_current_user_id();
  END IF;
  NEW.reviewed_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER duplicate_reviews_guard_trg BEFORE INSERT OR UPDATE ON duplicate_reviews
  FOR EACH ROW EXECUTE FUNCTION duplicate_reviews_guard();

-- Export records are immutable. Rows disappear only together with their (purged) session.
CREATE FUNCTION export_records_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v_status text;
  v_deleted timestamptz;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF in_maintenance() THEN
      RETURN NEW;
    END IF;
    SELECT s.status, s.deleted_at INTO v_status, v_deleted FROM count_sessions s WHERE s.id = NEW.session_id;
    IF v_deleted IS NOT NULL THEN
      PERFORM raise_rule('session_deleted');
    END IF;
    IF NEW.kind = 'final' AND v_status <> 'closed' THEN
      PERFORM raise_rule('session_not_closed');
    END IF;
    IF in_app_context() THEN
      NEW.created_by := ih_current_user_id();
    END IF;
    NEW.created_at := now();
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM count_sessions s WHERE s.id = OLD.session_id) THEN
      RETURN OLD;
    END IF;
  END IF;
  PERFORM raise_rule('export_immutable');
  RETURN NULL;
END
$$;
CREATE TRIGGER export_records_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON export_records
  FOR EACH ROW EXECUTE FUNCTION export_records_guard();

-- ---------------------------------------------------------------------------
-- Authentication / setup functions callable without a session
-- ---------------------------------------------------------------------------
CREATE FUNCTION public_info() RETURNS TABLE (workspace_name text, default_locale text, needs_setup boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  SELECT w.name,
         w.default_locale,
         (SELECT s.consumed_at IS NULL FROM setup_state s WHERE s.id = 1)
           AND NOT EXISTS (SELECT 1 FROM app_users u WHERE u.role = 'admin')
    FROM workspace w
   WHERE w.id = 1
$$;
GRANT EXECUTE ON FUNCTION public_info() TO ih_app;

-- Owner-only: stores the hash of a one-time setup code (printed to the server log, never sent over HTTP).
CREATE FUNCTION setup_issue_code(p_code_hash bytea, p_ttl interval) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ih, pg_catalog
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM setup_state s WHERE s.id = 1 AND s.consumed_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM app_users u WHERE u.role = 'admin') THEN
    RETURN false;
  END IF;
  UPDATE setup_state
     SET code_hash = p_code_hash, code_expires_at = now() + p_ttl, failed_attempts = 0
   WHERE id = 1;
  RETURN true;
END
$$;
-- Deliberately NOT granted to ih_app.

CREATE FUNCTION setup_complete(
  p_code_hash bytea,
  p_login_id text,
  p_display_name text,
  p_password_hash text,
  p_workspace_name text,
  p_locale text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
DECLARE
  st setup_state;
  v_uid uuid;
BEGIN
  SELECT * INTO st FROM setup_state WHERE id = 1 FOR UPDATE;
  IF st.consumed_at IS NOT NULL OR EXISTS (SELECT 1 FROM app_users u WHERE u.role = 'admin') THEN
    PERFORM raise_rule('setup_already_done');
  END IF;
  IF st.code_hash IS NULL OR st.code_expires_at IS NULL OR st.code_expires_at < now() THEN
    PERFORM raise_rule('setup_code_missing');
  END IF;
  IF st.failed_attempts >= 10 THEN
    PERFORM raise_rule('setup_code_locked');
  END IF;
  IF st.code_hash <> p_code_hash THEN
    -- Record the failure even though the caller's transaction is rolled back: use a separate call.
    PERFORM raise_rule('setup_code_invalid');
  END IF;
  INSERT INTO app_users (login_id, display_name, role, password_hash, locale)
  VALUES (p_login_id, p_display_name, 'admin', p_password_hash, p_locale)
  RETURNING id INTO v_uid;
  UPDATE setup_state SET consumed_at = now(), code_hash = NULL, code_expires_at = NULL WHERE id = 1;
  UPDATE workspace SET name = p_workspace_name, default_locale = p_locale, setup_completed_at = now() WHERE id = 1;
  PERFORM ih_audit('setup.complete', 'user', v_uid::text, NULL,
                   jsonb_build_object('login_id', p_login_id, 'workspace_name', p_workspace_name), p_display_name);
  RETURN v_uid;
END
$$;
GRANT EXECUTE ON FUNCTION setup_complete(bytea, text, text, text, text, text) TO ih_app;

CREATE FUNCTION setup_register_failure() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v integer;
BEGIN
  UPDATE setup_state SET failed_attempts = failed_attempts + 1 WHERE id = 1 AND consumed_at IS NULL
  RETURNING failed_attempts INTO v;
  RETURN coalesce(v, 0);
END
$$;
GRANT EXECUTE ON FUNCTION setup_register_failure() TO ih_app;

-- Returns the password hash so the application can verify it (scrypt runs in Node.js).
CREATE FUNCTION auth_lookup(p_login_id text)
RETURNS TABLE (user_id uuid, password_hash text, status text, recent_failures integer)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  SELECT u.id, u.password_hash, u.status,
         (SELECT count(*)::integer FROM login_attempts a
           WHERE a.login_id = lower(btrim(p_login_id)) AND NOT a.succeeded
             AND a.attempted_at > now() - interval '15 minutes')
    FROM (SELECT 1) one
    LEFT JOIN app_users u ON u.login_id = lower(btrim(p_login_id))
$$;
GRANT EXECUTE ON FUNCTION auth_lookup(text) TO ih_app;

CREATE FUNCTION auth_record_attempt(p_login_id text, p_succeeded boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  INSERT INTO login_attempts (login_id, succeeded) VALUES (left(lower(btrim(p_login_id)), 64), p_succeeded);
  DELETE FROM login_attempts WHERE attempted_at < now() - interval '1 day';
$$;
GRANT EXECUTE ON FUNCTION auth_record_attempt(text, boolean) TO ih_app;

CREATE FUNCTION auth_create_session(p_user_id uuid, p_token_hash bytea, p_ttl interval, p_user_agent text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_users u WHERE u.id = p_user_id AND u.status = 'active') THEN
    PERFORM raise_rule('user_inactive');
  END IF;
  INSERT INTO auth_sessions (token_hash, user_id, expires_at, user_agent)
  VALUES (p_token_hash, p_user_id, now() + p_ttl, left(p_user_agent, 200));
  DELETE FROM auth_sessions WHERE expires_at < now() - interval '7 days';
END
$$;
GRANT EXECUTE ON FUNCTION auth_create_session(uuid, bytea, interval, text) TO ih_app;

-- Revokes the caller's own session (logout).
CREATE FUNCTION auth_revoke_current() RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  UPDATE auth_sessions SET revoked_at = now()
   WHERE token_hash = sha256(convert_to(nullif(current_setting('ih.session_token', true), ''), 'UTF8'))
     AND revoked_at IS NULL;
$$;
GRANT EXECUTE ON FUNCTION auth_revoke_current() TO ih_app;

-- Sliding expiry: extend the current session when it is used.
CREATE FUNCTION auth_touch_current(p_ttl interval) RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  UPDATE auth_sessions SET last_seen_at = now(), expires_at = greatest(expires_at, now() + p_ttl)
   WHERE token_hash = sha256(convert_to(nullif(current_setting('ih.session_token', true), ''), 'UTF8'))
     AND revoked_at IS NULL AND expires_at > now()
     AND last_seen_at < now() - interval '5 minutes';
$$;
GRANT EXECUTE ON FUNCTION auth_touch_current(interval) TO ih_app;

CREATE FUNCTION invitation_peek(p_token_hash bytea)
RETURNS TABLE (login_id text, display_name text, role text, valid boolean, workspace_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  SELECT i.login_id, i.display_name, i.role,
         (i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
           AND NOT EXISTS (SELECT 1 FROM app_users u WHERE u.login_id = i.login_id)),
         (SELECT w.name FROM workspace w WHERE w.id = 1)
    FROM invitations i
   WHERE i.token_hash = p_token_hash
$$;
GRANT EXECUTE ON FUNCTION invitation_peek(bytea) TO ih_app;

CREATE FUNCTION invitation_accept(p_token_hash bytea, p_display_name text, p_password_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
DECLARE
  inv invitations;
  v_uid uuid;
BEGIN
  SELECT * INTO inv FROM invitations WHERE token_hash = p_token_hash FOR UPDATE;
  IF inv.id IS NULL OR inv.accepted_at IS NOT NULL OR inv.revoked_at IS NOT NULL OR inv.expires_at <= now() THEN
    PERFORM raise_rule('invitation_invalid');
  END IF;
  IF EXISTS (SELECT 1 FROM app_users u WHERE u.login_id = inv.login_id) THEN
    PERFORM raise_rule('login_id_taken');
  END IF;
  INSERT INTO app_users (login_id, display_name, role, password_hash)
  VALUES (inv.login_id, p_display_name, inv.role, p_password_hash)
  RETURNING id INTO v_uid;
  UPDATE invitations SET accepted_at = now(), accepted_user_id = v_uid WHERE id = inv.id;
  PERFORM ih_audit('user.invitation_accepted', 'user', v_uid::text, NULL,
                   jsonb_build_object('login_id', inv.login_id, 'role', inv.role, 'invitation_id', inv.id), p_display_name);
  RETURN v_uid;
END
$$;
GRANT EXECUTE ON FUNCTION invitation_accept(bytea, text, text) TO ih_app;

CREATE FUNCTION password_reset_peek(p_token_hash bytea)
RETURNS TABLE (login_id text, valid boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  SELECT u.login_id, (r.used_at IS NULL AND r.revoked_at IS NULL AND r.expires_at > now() AND u.status = 'active')
    FROM password_resets r JOIN app_users u ON u.id = r.user_id
   WHERE r.token_hash = p_token_hash
$$;
GRANT EXECUTE ON FUNCTION password_reset_peek(bytea) TO ih_app;

CREATE FUNCTION password_reset_consume(p_token_hash bytea, p_password_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
DECLARE
  r password_resets;
BEGIN
  SELECT * INTO r FROM password_resets WHERE token_hash = p_token_hash FOR UPDATE;
  IF r.id IS NULL OR r.used_at IS NOT NULL OR r.revoked_at IS NOT NULL OR r.expires_at <= now() THEN
    PERFORM raise_rule('reset_invalid');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app_users u WHERE u.id = r.user_id AND u.status = 'active') THEN
    PERFORM raise_rule('reset_invalid');
  END IF;
  UPDATE app_users SET password_hash = p_password_hash WHERE id = r.user_id;
  UPDATE auth_sessions SET revoked_at = now() WHERE user_id = r.user_id AND revoked_at IS NULL;
  UPDATE password_resets SET used_at = now() WHERE id = r.id;
  UPDATE password_resets SET revoked_at = now() WHERE user_id = r.user_id AND used_at IS NULL AND revoked_at IS NULL;
  PERFORM ih_audit('user.password_reset', 'user', r.user_id::text, NULL, jsonb_build_object('reset_id', r.id), 'password-reset');
  RETURN r.user_id;
END
$$;
GRANT EXECUTE ON FUNCTION password_reset_consume(bytea, text) TO ih_app;

-- Physically removes soft-deleted sessions older than the retention period.
CREATE FUNCTION purge_expired_sessions(p_dry_run boolean)
RETURNS TABLE (session_id uuid, session_name text, deleted_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
DECLARE
  v_retention integer;
  v_ids uuid[];
BEGIN
  IF in_app_context() AND coalesce(ih_current_role(), '') <> 'admin' THEN
    PERFORM raise_rule('forbidden');
  END IF;
  SELECT w.retention_days INTO v_retention FROM workspace w WHERE w.id = 1;
  RETURN QUERY
    SELECT s.id, s.name, s.deleted_at FROM count_sessions s
     WHERE s.deleted_at IS NOT NULL AND s.deleted_at < now() - make_interval(days => v_retention)
     ORDER BY s.deleted_at;
  IF NOT p_dry_run THEN
    SELECT array_agg(s.id) INTO v_ids FROM count_sessions s
     WHERE s.deleted_at IS NOT NULL AND s.deleted_at < now() - make_interval(days => v_retention);
    IF v_ids IS NOT NULL THEN
      DELETE FROM count_sessions s WHERE s.id = ANY (v_ids);
      PERFORM ih_audit('session.purge_expired', 'session', NULL, NULL,
                       jsonb_build_object('session_ids', to_jsonb(v_ids), 'retention_days', v_retention), 'system');
    END IF;
  END IF;
END
$$;
GRANT EXECUTE ON FUNCTION purge_expired_sessions(boolean) TO ih_app;

-- The signed-in user's own password hash (needed to verify "current password" on change).
CREATE FUNCTION my_password_hash() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ih, pg_catalog
AS $$
  SELECT u.password_hash FROM app_users u WHERE u.id = ih_current_user_id()
$$;
GRANT EXECUTE ON FUNCTION my_password_hash() TO ih_app;

-- Display names for "recorded by" columns. Only for signed-in callers; no login ids or hashes.
CREATE VIEW user_directory WITH (security_barrier = true) AS
  SELECT u.id, u.display_name, u.role, u.status
    FROM app_users u
   WHERE ih_current_user_id() IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Privileges for the application role
-- ---------------------------------------------------------------------------
GRANT SELECT ON user_directory TO ih_app;
GRANT SELECT, UPDATE ON workspace TO ih_app;
-- password_hash is deliberately not selectable by the app role (see my_password_hash()).
GRANT SELECT (id, login_id, display_name, role, status, locale, theme, created_at, updated_at, version) ON app_users TO ih_app;
GRANT UPDATE (display_name, role, status, password_hash, locale, theme) ON app_users TO ih_app;
GRANT SELECT, INSERT, UPDATE ON invitations TO ih_app;
GRANT SELECT, INSERT, UPDATE ON password_resets TO ih_app;
GRANT SELECT, INSERT, UPDATE ON categories, locations, units, items TO ih_app;
GRANT SELECT, INSERT, UPDATE ON count_sessions TO ih_app;
GRANT SELECT ON session_revisions TO ih_app;
GRANT SELECT, INSERT, UPDATE ON count_lines TO ih_app;
GRANT SELECT, INSERT, UPDATE ON duplicate_reviews TO ih_app;
GRANT SELECT, INSERT ON export_records TO ih_app;
GRANT SELECT, INSERT ON import_jobs TO ih_app;
GRANT SELECT ON audit_events TO ih_app;
-- auth_sessions, login_attempts, setup_state: no direct access at all.

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
ALTER TABLE workspace ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE setup_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE units ENABLE ROW LEVEL SECURITY;
ALTER TABLE items ENABLE ROW LEVEL SECURITY;
ALTER TABLE count_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE count_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE duplicate_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE export_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_select ON workspace FOR SELECT TO ih_app
  USING ((SELECT ih_current_role()) IS NOT NULL);
CREATE POLICY workspace_update ON workspace FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) = 'admin') WITH CHECK ((SELECT ih_current_role()) = 'admin');

CREATE POLICY app_users_select ON app_users FOR SELECT TO ih_app
  USING (id = (SELECT ih_current_user_id()) OR (SELECT ih_current_role()) = 'admin');
CREATE POLICY app_users_update ON app_users FOR UPDATE TO ih_app
  USING (id = (SELECT ih_current_user_id()) OR (SELECT ih_current_role()) = 'admin')
  WITH CHECK (id = (SELECT ih_current_user_id()) OR (SELECT ih_current_role()) = 'admin');

CREATE POLICY invitations_select ON invitations FOR SELECT TO ih_app
  USING ((SELECT ih_current_role()) = 'admin');
CREATE POLICY invitations_insert ON invitations FOR INSERT TO ih_app
  WITH CHECK ((SELECT ih_current_role()) = 'admin' AND created_by = (SELECT ih_current_user_id()));
CREATE POLICY invitations_update ON invitations FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) = 'admin') WITH CHECK ((SELECT ih_current_role()) = 'admin');

CREATE POLICY password_resets_select ON password_resets FOR SELECT TO ih_app
  USING ((SELECT ih_current_role()) = 'admin');
CREATE POLICY password_resets_insert ON password_resets FOR INSERT TO ih_app
  WITH CHECK ((SELECT ih_current_role()) = 'admin' AND created_by = (SELECT ih_current_user_id()));
CREATE POLICY password_resets_update ON password_resets FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) = 'admin') WITH CHECK ((SELECT ih_current_role()) = 'admin');

CREATE POLICY categories_select ON categories FOR SELECT TO ih_app USING ((SELECT ih_current_role()) IS NOT NULL);
CREATE POLICY categories_insert ON categories FOR INSERT TO ih_app WITH CHECK ((SELECT ih_current_role()) = 'admin');
CREATE POLICY categories_update ON categories FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) = 'admin') WITH CHECK ((SELECT ih_current_role()) = 'admin');
CREATE POLICY locations_select ON locations FOR SELECT TO ih_app USING ((SELECT ih_current_role()) IS NOT NULL);
CREATE POLICY locations_insert ON locations FOR INSERT TO ih_app WITH CHECK ((SELECT ih_current_role()) = 'admin');
CREATE POLICY locations_update ON locations FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) = 'admin') WITH CHECK ((SELECT ih_current_role()) = 'admin');
CREATE POLICY units_select ON units FOR SELECT TO ih_app USING ((SELECT ih_current_role()) IS NOT NULL);
CREATE POLICY units_insert ON units FOR INSERT TO ih_app WITH CHECK ((SELECT ih_current_role()) = 'admin');
CREATE POLICY units_update ON units FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) = 'admin') WITH CHECK ((SELECT ih_current_role()) = 'admin');
CREATE POLICY items_select ON items FOR SELECT TO ih_app USING ((SELECT ih_current_role()) IS NOT NULL);
CREATE POLICY items_insert ON items FOR INSERT TO ih_app WITH CHECK ((SELECT ih_current_role()) = 'admin');
CREATE POLICY items_update ON items FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) = 'admin') WITH CHECK ((SELECT ih_current_role()) = 'admin');

CREATE POLICY count_sessions_select ON count_sessions FOR SELECT TO ih_app
  USING ((SELECT ih_current_role()) IS NOT NULL AND (deleted_at IS NULL OR (SELECT ih_current_role()) = 'admin'));
CREATE POLICY count_sessions_insert ON count_sessions FOR INSERT TO ih_app
  WITH CHECK ((SELECT ih_current_role()) = 'admin');
CREATE POLICY count_sessions_update ON count_sessions FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) = 'admin') WITH CHECK ((SELECT ih_current_role()) = 'admin');

CREATE POLICY session_revisions_select ON session_revisions FOR SELECT TO ih_app
  USING ((SELECT ih_current_role()) IS NOT NULL);

CREATE POLICY count_lines_select ON count_lines FOR SELECT TO ih_app
  USING ((SELECT ih_current_role()) IS NOT NULL
         AND session_id IN (SELECT s.id FROM count_sessions s));
CREATE POLICY count_lines_insert ON count_lines FOR INSERT TO ih_app
  WITH CHECK ((SELECT ih_current_role()) IN ('admin', 'worker'));
CREATE POLICY count_lines_update ON count_lines FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) IN ('admin', 'worker'))
  WITH CHECK ((SELECT ih_current_role()) IN ('admin', 'worker'));

CREATE POLICY duplicate_reviews_select ON duplicate_reviews FOR SELECT TO ih_app
  USING ((SELECT ih_current_role()) IS NOT NULL);
CREATE POLICY duplicate_reviews_insert ON duplicate_reviews FOR INSERT TO ih_app
  WITH CHECK ((SELECT ih_current_role()) IN ('admin', 'worker'));
CREATE POLICY duplicate_reviews_update ON duplicate_reviews FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) IN ('admin', 'worker'))
  WITH CHECK ((SELECT ih_current_role()) IN ('admin', 'worker'));

CREATE POLICY export_records_select ON export_records FOR SELECT TO ih_app
  USING ((SELECT ih_current_role()) IS NOT NULL
         AND session_id IN (SELECT s.id FROM count_sessions s)
         AND (kind = 'final' OR (SELECT ih_current_role()) = 'admin'));
CREATE POLICY export_records_insert ON export_records FOR INSERT TO ih_app
  WITH CHECK ((SELECT ih_current_role()) = 'admin');

CREATE POLICY import_jobs_select ON import_jobs FOR SELECT TO ih_app USING ((SELECT ih_current_role()) = 'admin');
CREATE POLICY import_jobs_insert ON import_jobs FOR INSERT TO ih_app
  WITH CHECK ((SELECT ih_current_role()) = 'admin' AND created_by = (SELECT ih_current_user_id()));

CREATE POLICY audit_events_select ON audit_events FOR SELECT TO ih_app
  USING ((SELECT ih_current_role()) = 'admin');

-- Sequences used by identity columns are only touched through SECURITY DEFINER functions.
