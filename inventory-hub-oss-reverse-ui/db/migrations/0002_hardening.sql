-- Inventory Hub — hardening after the first independent review (2026-12-03).
-- Never edit this file after it has been applied; add a new migration instead.

SET search_path = ih, pg_catalog;

-- ---------------------------------------------------------------------------
-- 1. pg_temp must come last in every pinned search_path.
--    When pg_temp is not listed, PostgreSQL searches it FIRST for tables, so SQL running as the app role could
--    shadow e.g. auth_sessions or count_sessions with a temporary table inside a function.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  f regprocedure;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure
      FROM pg_proc p
     WHERE p.pronamespace = 'ih'::regnamespace
       AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%')
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = ih, pg_catalog, pg_temp', f);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Last-admin protection under concurrency.
--    Two admins demoting/disabling each other at the same moment could both pass the "another active admin
--    exists" check. The advisory lock serialises these checks; the EXISTS query then runs with a fresh snapshot.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_users_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ih, pg_catalog, pg_temp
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
    PERFORM pg_advisory_xact_lock(724100320);
    IF NOT EXISTS (SELECT 1 FROM app_users u WHERE u.role = 'admin' AND u.status = 'active' AND u.id <> OLD.id) THEN
      PERFORM raise_rule('last_admin');
    END IF;
  END IF;
  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Links issued by someone who is no longer an active admin stop working.
--    Otherwise a disabled or demoted admin could keep a pending admin invitation or a reset link for another user.
-- ---------------------------------------------------------------------------
CREATE FUNCTION app_users_revoke_links() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.role = 'admin' AND OLD.status = 'active' AND (NEW.role <> 'admin' OR NEW.status <> 'active') THEN
    UPDATE invitations SET revoked_at = now()
     WHERE created_by = NEW.id AND accepted_at IS NULL AND revoked_at IS NULL;
    UPDATE password_resets SET revoked_at = now()
     WHERE created_by = NEW.id AND used_at IS NULL AND revoked_at IS NULL;
  END IF;
  IF NEW.status = 'disabled' AND OLD.status <> 'disabled' THEN
    UPDATE password_resets SET revoked_at = now()
     WHERE user_id = NEW.id AND used_at IS NULL AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER app_users_revoke_links_trg AFTER UPDATE ON app_users FOR EACH ROW EXECUTE FUNCTION app_users_revoke_links();

-- ---------------------------------------------------------------------------
-- 4. Line and duplicate-review writes vs. close / final export.
--    The guards read the session status without a lock, so a write could commit after the final export (changing
--    an exported session) or between the export's read and commit (missing from the snapshot).
--    These triggers run before the guards (triggers of the same kind fire in name order: "..._a_lock_..." <
--    "..._guard_...") and hold FOR SHARE on the session row until commit. That conflicts with the status UPDATE of
--    close/export, and createExport locks the session FOR UPDATE before reading lines, so either the write waits
--    for the export (and then sees "exported") or the export waits for the write (and includes it).
--    SECURITY DEFINER because a worker's RLS UPDATE policy would hide the row from SELECT ... FOR SHARE.
-- ---------------------------------------------------------------------------
CREATE FUNCTION lock_session_for_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ih, pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM count_sessions s WHERE s.id = NEW.session_id FOR SHARE;
  RETURN NEW;
END
$$;
CREATE TRIGGER count_lines_a_lock_session_trg BEFORE INSERT OR UPDATE ON count_lines
  FOR EACH ROW EXECUTE FUNCTION lock_session_for_write();
CREATE TRIGGER duplicate_reviews_a_lock_session_trg BEFORE INSERT OR UPDATE ON duplicate_reviews
  FOR EACH ROW EXECUTE FUNCTION lock_session_for_write();

-- ---------------------------------------------------------------------------
-- 5. No function in schema ih is executable by PUBLIC.
--    "ALTER DEFAULT PRIVILEGES IN SCHEMA ih REVOKE ..." in 0001 cannot remove the global default grant, so every
--    function was executable by PUBLIC (harmless only because PUBLIC lacks USAGE on the schema). The explicit
--    grants to ih_app are unaffected. Every later migration must end with this statement as well
--    (tests/db/rls-and-rules.test.ts checks it).
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ih FROM PUBLIC;
