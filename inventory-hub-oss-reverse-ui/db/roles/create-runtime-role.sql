-- Optional hardening for PostgreSQL servers (Supabase, Neon, your own server).
-- Run ONCE as the database owner (e.g. in the provider's SQL editor), replacing the password.
-- Then use this role in DATABASE_URL and the owner in MIGRATION_DATABASE_URL.
-- See docs/deployment/configuration.md.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ih_app') THEN
    CREATE ROLE ih_app NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

CREATE ROLE inventory_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION
  PASSWORD 'REPLACE_WITH_A_LONG_RANDOM_PASSWORD';
GRANT ih_app TO inventory_runtime;
-- When provisioning after the Open Factory migration, allow the login to assume the scoped reader.
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'ih_ofl_reader') THEN
    GRANT ih_ofl_reader TO inventory_runtime;
  END IF;
END $$;

-- Some providers require explicit CONNECT on the database:
-- GRANT CONNECT ON DATABASE your_database TO inventory_runtime;
