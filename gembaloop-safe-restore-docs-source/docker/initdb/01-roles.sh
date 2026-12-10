#!/bin/sh
# Runs once, when the database volume is first created.
# Creates the least-privilege roles the application uses:
#   gl_app     NOLOGIN  — owns no objects, gets only the grants in the migrations, RLS is forced for it
#   gemba_app  LOGIN    — what the app connects as; it can do nothing until it switches to gl_app
set -eu

psql -v ON_ERROR_STOP=1 -v app_pw="$GL_DB_APP_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
create role gl_app nologin;
create role gemba_app login password :'app_pw' noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant gl_app to gemba_app;
revoke all on database gemba from public;
grant connect on database gemba to gemba_app;
SQL
