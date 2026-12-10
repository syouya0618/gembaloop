-- Provider credentials are separate from user sessions. A restored installation keeps
-- its identity via the workspace backup, but requires fresh integration credentials.
SET search_path = ih, pg_catalog;
ALTER TABLE workspace ADD COLUMN ofl_instance_id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE TABLE ofl_credentials (
  id uuid PRIMARY KEY, label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  secret_hash bytea NOT NULL CHECK (octet_length(secret_hash) = 32),
  scope text NOT NULL CHECK (scope IN ('inventory:read','none')),
  created_by uuid NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  revoked_at timestamptz, last_used_at timestamptz
);
ALTER TABLE ofl_credentials ENABLE ROW LEVEL SECURITY;
CREATE POLICY ofl_admin_list ON ofl_credentials FOR SELECT TO ih_app USING ((SELECT ih_current_role()) = 'admin');
CREATE POLICY ofl_admin_issue ON ofl_credentials FOR INSERT TO ih_app
  WITH CHECK ((SELECT ih_current_role()) = 'admin' AND created_by = (SELECT ih_current_user_id()) AND scope = 'inventory:read');
CREATE POLICY ofl_admin_revoke ON ofl_credentials FOR UPDATE TO ih_app
  USING ((SELECT ih_current_role()) = 'admin' AND revoked_at IS NULL)
  WITH CHECK ((SELECT ih_current_role()) = 'admin' AND revoked_at IS NOT NULL);
GRANT SELECT(id,label,scope,created_at,expires_at,revoked_at,last_used_at) ON ofl_credentials TO ih_app;
GRANT INSERT(id,label,scope,secret_hash,created_by,expires_at), UPDATE(revoked_at) ON ofl_credentials TO ih_app;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ih_ofl_reader') THEN
    CREATE ROLE ih_ofl_reader NOLOGIN NOINHERIT NOBYPASSRLS;
  ELSIF EXISTS (SELECT FROM pg_roles WHERE rolname = 'ih_ofl_reader' AND
     (rolsuper OR rolcanlogin OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member = 'ih_ofl_reader'::regrole) THEN
    RAISE EXCEPTION 'unexpected attributes or memberships on ih_ofl_reader';
  END IF;
END $$;
GRANT ih_ofl_reader TO CURRENT_USER;
-- The standard restricted server login is created by the deployment scripts before migrations.
-- Custom restricted logins need membership in this read-only role as well.
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'inventory_runtime') THEN
    GRANT ih_ofl_reader TO inventory_runtime;
  END IF;
END $$;
GRANT USAGE ON SCHEMA ih TO ih_ofl_reader;

-- Only credential metadata is accessed with definer rights. Business reads below run as
-- a non-owner, non-bypass role. The caller cannot substitute a scope or a user id.
CREATE FUNCTION ih.ofl_scope() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ih, pg_catalog, pg_temp AS $$
DECLARE
  presented text := current_setting('ih.ofl_bearer',true);
  expected bytea; actual bytea; result text; difference int := 0;
BEGIN
  IF presented IS NULL OR presented !~ '^ihr_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$' THEN RETURN NULL; END IF;
  SELECT c.secret_hash,c.scope INTO expected,result FROM ofl_credentials c JOIN app_users u ON u.id=c.created_by
    WHERE c.id=substring(presented from 5 for 36)::uuid AND c.revoked_at IS NULL AND c.expires_at > statement_timestamp()
      AND u.status='active' AND u.role='admin';
  IF NOT FOUND THEN RETURN NULL; END IF;
  actual := sha256(convert_to(presented,'UTF8'));
  FOR i IN 0..31 LOOP difference := difference | (get_byte(actual,i) # get_byte(expected,i)); END LOOP;
  IF difference <> 0 THEN RETURN NULL; END IF;
  RETURN result;
END $$;

CREATE FUNCTION ih.ofl_record_use() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ih, pg_catalog, pg_temp AS $$
BEGIN
  IF ih.ofl_scope() = 'inventory:read' THEN
    UPDATE ofl_credentials SET last_used_at=statement_timestamp()
      WHERE id=substring(current_setting('ih.ofl_bearer') from 5 for 36)::uuid AND revoked_at IS NULL AND expires_at > statement_timestamp();
    RETURN FOUND;
  END IF;
  RETURN false;
END $$;
GRANT EXECUTE ON FUNCTION ih.ofl_scope(), ih.ofl_record_use() TO ih_ofl_reader;
GRANT SELECT(ofl_instance_id) ON workspace TO ih_ofl_reader;
GRANT SELECT(id,name,is_active) ON locations TO ih_ofl_reader;
GRANT SELECT(id,sku,name,unit,location_id,is_active) ON items TO ih_ofl_reader;
GRANT SELECT(id,status,deleted_at) ON count_sessions TO ih_ofl_reader;
GRANT SELECT(id,session_id,kind,snapshot,snapshot_sha256) ON export_records TO ih_ofl_reader;
CREATE POLICY ofl_workspace ON workspace FOR SELECT TO ih_ofl_reader USING ((SELECT ih.ofl_scope()) = 'inventory:read');
CREATE POLICY ofl_locations ON locations FOR SELECT TO ih_ofl_reader USING ((SELECT ih.ofl_scope()) = 'inventory:read');
CREATE POLICY ofl_items ON items FOR SELECT TO ih_ofl_reader USING ((SELECT ih.ofl_scope()) = 'inventory:read');
CREATE POLICY ofl_exported_sessions ON count_sessions FOR SELECT TO ih_ofl_reader
  USING ((SELECT ih.ofl_scope()) = 'inventory:read' AND status='exported' AND deleted_at IS NULL);
CREATE POLICY ofl_final_exports ON export_records FOR SELECT TO ih_ofl_reader
  USING ((SELECT ih.ofl_scope()) = 'inventory:read' AND kind='final'
    AND EXISTS (SELECT 1 FROM count_sessions s WHERE s.id=session_id AND s.status='exported' AND s.deleted_at IS NULL));
REVOKE EXECUTE ON FUNCTION ih.ofl_scope(), ih.ofl_record_use() FROM PUBLIC;
