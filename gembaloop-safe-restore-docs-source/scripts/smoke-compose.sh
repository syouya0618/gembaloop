#!/bin/sh
# Fresh-install smoke test of the Docker Compose stack (throw-away project name and volumes).
# Proves: image builds, DB roles are created, migrations run, the app answers, setup works,
# an unauthenticated API call is rejected, data survives a restart. Cleans up after itself.
# Usage: pnpm smoke:compose        (needs Docker; uses host port 3999)
set -eu

PROJECT="gl-smoke-$$"
PORT=3999
BASE="http://127.0.0.1:$PORT"
export GL_DB_OWNER_PASSWORD="$(openssl rand -hex 24)"
export GL_DB_APP_PASSWORD="$(openssl rand -hex 24)"
export GL_SECRET_KEY="$(openssl rand -hex 32)"
export GL_SETUP_CODE="SMOKE-$(openssl rand -hex 6)"
export GL_PUBLIC_ORIGIN="$BASE"
export GL_PORT="$PORT"
JAR="$(mktemp)"

cleanup() {
  docker compose -p "$PROJECT" down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$JAR"
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$1"; }
wait_healthy() {
  i=0
  until curl -fsS "$BASE/api/v1/health" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 90 ]; then echo "app did not become healthy"; docker compose -p "$PROJECT" logs app | tail -40; exit 1; fi
    sleep 2
  done
}

step "build + start"
docker compose -p "$PROJECT" up -d --build
wait_healthy

step "unauthenticated API call is rejected (401)"
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' "$BASE/api/v1/ops/home.summary")"
[ "$code" = "401" ] || { echo "expected 401, got $code"; exit 1; }

step "first-run setup creates the administrator"
curl -fsS -c "$JAR" -H 'content-type: application/json' -H "origin: $BASE" \
  -d "{\"code\":\"$GL_SETUP_CODE\",\"orgName\":\"Smoke Site\",\"login\":\"admin@smoke.invalid\",\"name\":\"Smoke Admin\",\"password\":\"smoke-password-123\"}" \
  "$BASE/api/v1/auth/setup" >/dev/null

step "setup cannot be repeated"
code="$(curl -s -o /dev/null -w '%{http_code}' -H 'content-type: application/json' -H "origin: $BASE" -d "{\"code\":\"$GL_SETUP_CODE\",\"orgName\":\"x\",\"login\":\"b@smoke.invalid\",\"name\":\"b\",\"password\":\"smoke-password-123\"}" "$BASE/api/v1/auth/setup")"
[ "$code" = "422" ] || { echo "expected 422, got $code"; exit 1; }

step "authenticated call works with the CSRF token"
csrf="$(curl -fsS -b "$JAR" "$BASE/api/v1/auth/state" | sed -n 's/.*"csrf":"\([^"]*\)".*/\1/p')"
[ -n "$csrf" ] || { echo "no csrf token"; exit 1; }
curl -fsS -b "$JAR" -H 'content-type: application/json' -H "origin: $BASE" -H "x-gl-csrf: $csrf" -d '{}' "$BASE/api/v1/ops/session.me" | grep -q '"role":"admin"'

step "the application role cannot run DDL"
if docker compose -p "$PROJECT" exec -T db psql "postgres://gemba_app:$GL_DB_APP_PASSWORD@localhost:5432/gemba" -c 'set role gl_app; create table gl.x (a int)' >/dev/null 2>&1; then
  echo "gl_app was able to create a table"; exit 1
fi

step "data survives a restart"
docker compose -p "$PROJECT" restart app >/dev/null
wait_healthy
curl -fsS "$BASE/api/v1/auth/state" | grep -q '"needsSetup":false'

printf '\nSMOKE PASS\n'
