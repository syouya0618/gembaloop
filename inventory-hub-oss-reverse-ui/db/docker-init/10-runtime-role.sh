#!/bin/sh
# Runs once when the PostgreSQL volume is created (docker-entrypoint-initdb.d).
# Creates the restricted login role the web app uses at runtime:
#   - cannot own or alter tables, cannot bypass Row Level Security
#   - may only act through the "ih_app" role that the migrations grant privileges to
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v runtime_pw="$RUNTIME_DB_PASSWORD" <<'EOSQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ih_app') THEN
    CREATE ROLE ih_app NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;
CREATE ROLE inventory_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;
ALTER ROLE inventory_runtime PASSWORD :'runtime_pw';
GRANT ih_app TO inventory_runtime;
EOSQL
