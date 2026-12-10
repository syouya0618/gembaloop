# Backup and restore

[日本語](backup-restore.ja.md)

There are two ways to back up a GembaLoop installation. Choose by size.

| Method | Use when | Contains |
|---|---|---|
| **In-app backup** (Settings → Backup) | Photos total 300 MB or less | One JSON file: all records, settings and photos |
| **`pg_dump` + copy of the photo volume** | Larger sites, or scheduled backups from the host | A database dump plus the files under `GL_DATA_DIR` |

Whichever you use, a backup you have never restored is not a backup. Rehearse a restore before you need one.

## What is at stake

| Data | Where it lives |
|---|---|
| Records, settings, users, audit log | PostgreSQL (`db-data` volume in Docker Compose) |
| Photos | Files under `GL_DATA_DIR/blobs` (`app-data` volume), or the `gl.blobs` table when `GL_BLOB_STORE=db` |
| Secrets | Your `.env` file. Back it up separately and keep it private |

Keep `GL_SECRET_KEY` in your secret manager. A restore never resumes the Inventory Hub connection automatically; re-enter the current inventory read token and issue new provider keys only after checking the peer.

## In-app backup

Only administrators can back up and restore. Both actions are written to the audit log.

### Download a backup

1. Open Settings → Backup.
2. Press **Download backup**. The browser saves `gemba-loop-backup-YYYY-MM-DD.json`.

**Treat the file as a secret.** It contains password hashes, and the hashes of paired displays (Open Factory Link credentials are never included), in addition to all your records and photos.

What the file does not contain: sign-in sessions, unused invite / reset / pairing codes, cached Inventory Hub data and rate-limit counters.

If the photos exceed 300 MB the export stops with a message telling you to use `pg_dump` instead.

### Restore a backup

A restore **replaces all current data** with the content of the file.

1. Open Settings → Backup on the installation you want to restore into. It accepts the current schema and legacy schemas 1–2. Any Open Factory Link credentials in older files are discarded.
2. Press **Choose backup file** and select the JSON file.
3. Press **Validate (dry-run)**. The server performs the complete restore inside a database transaction and then rolls it back. Nothing changes. The report shows when the backup was made, its instance id, the number of rows per table and the number of photo files. A warning appears when photo files referenced by the records are missing from the file.
4. Check the report. If it is the backup you expect, type `RESTORE` and press **Replace everything and restore**.
5. Everyone is signed out. Sign in with an account that existed when the backup was made.

The restore is refused, and nothing changes, when:

- the file is not a GembaLoop backup or was made by an unsupported schema version (only the current version and schemas 1–2 are accepted);
- the backup does not contain exactly one organisation row or has no active administrator;
- the database rejects any row.

Notes:

- Paired displays may work again after restore. All Open Factory Link credentials, including keys from a schema-1 backup and keys subsequently issued on the target, are unusable after a real restore. A dry run leaves credentials unchanged. Never reconnect until the intended peer is verified.
- With file storage, photo files that are on disk but not part of the backup are left in place.
- To restore onto a new machine, install the same version, complete first-run setup with a temporary administrator, then restore. The temporary account is replaced by the accounts from the backup.

## `pg_dump` and the photo volume

Use this for sites with more than 300 MB of photos, or to script backups on the host. The commands below use the service names (`db`, `app`), database name (`gemba`) and owner role (`gemba_owner`) from [`docker-compose.yml`](../../docker-compose.yml).

> These commands were written from the Compose file and were not executed in the environment where this version was written. Rehearse them on your installation.

### Back up

```sh
# 1. Database (custom format)
docker compose exec -T db pg_dump -U gemba_owner -d gemba -Fc --exclude-table-data=gl.api_tokens --exclude-table-data=gl.connections --exclude-table-data=gl.remote_cache > gemba-db.dump

# 2. Photos (not needed when GL_BLOB_STORE=db)
docker compose exec -T app tar -C /data -cf - . > gemba-photos.tar
```

Take both at a quiet time so that they match. Store them, and a copy of `.env`, away from the host.

### Restore

Rehearse first against a disposable Compose copy of the same version. Use a dump only from a trusted source: restoring it can execute SQL from that source. The [PostgreSQL 17 restore manual](https://www.postgresql.org/docs/17/app-pgrestore.html) documents all-or-nothing restore with `--single-transaction`; do not add parallel jobs or remove this protection to work around a failure.

Schedule downtime. Pause any automation that could start or replace containers. On the Docker host, enter the verified target project's directory (including its `.env` and Compose file), and set `GL_RESTORE_CONTEXT`, `GL_RESTORE_PROJECT`, `GL_RESTORE_DUMP`, and `GL_RESTORE_SHA256` in your shell. Verify the context and project against your runbook. Use the independently recorded SHA-256 of the intended database dump, not a new hash of an unverified file. The script pins the existing app and database container IDs and uses one local checksum-verified copy of the dump.

For file-backed photos, while the app is stopped, restore the matching photo archive to the intended `/data` volume using your approved offline volume-restore method **before** running this block. Do not start the app to restore photos. No separate archive is needed for `GL_BLOB_STORE=db`.

```sh
(
  set -eu
  : "${GL_RESTORE_CONTEXT:?Set the verified Docker context}"
  : "${GL_RESTORE_PROJECT:?Set the verified Compose project name}"
  : "${GL_RESTORE_DUMP:?Set the path to the trusted custom-format dump}"
  : "${GL_RESTORE_SHA256:?Set the independently recorded dump SHA-256}"

  root=$(pwd -P)
  umask 077
  staged=$(mktemp -d)
  trap 'rm -f -- "$staged/gemba.dump"; rmdir -- "$staged"' EXIT
  cp -- "$GL_RESTORE_DUMP" "$staged/gemba.dump"
  sum=$(shasum -a 256 "$staged/gemba.dump")
  [ "${sum%% *}" = "$GL_RESTORE_SHA256" ] || { echo 'STOP: dump checksum differs' >&2; exit 1; }

  dc() { docker --context "$GL_RESTORE_CONTEXT" compose --project-directory "$root" --project-name "$GL_RESTORE_PROJECT" --env-file "$root/.env" --file "$root/docker-compose.yml" "$@"; }
  dk() { docker --context "$GL_RESTORE_CONTEXT" "$@"; }

  app=$(dc ps --all --quiet app)
  db=$(dc ps --all --quiet db)
  single_id() {
    case "$1" in ''|*[!0-9a-f]*) return 1;; esac
    [ "${#1}" -ge 12 ] && [ "${#1}" -le 64 ]
  }
  single_id "$app" && single_id "$db" && [ "$app" != "$db" ] || { echo 'STOP: expected one app and one DB container' >&2; exit 1; }

  dk stop "$app" >/dev/null
  assert_stopped() {
    state=$(dk inspect --format '{{.State.Status}}' "$app") || return 1
    case "$state" in exited|created) return 0;; *) return 1;; esac
  }
  assert_stopped || { echo 'STOP: app is not confirmed stopped' >&2; exit 1; }

  dk exec -i "$db" pg_restore -U gemba_owner -d gemba \
    --single-transaction --exit-on-error --clean --if-exists < "$staged/gemba.dump" ||
    { echo 'STOP: restore failed; do not start the app' >&2; exit 1; }

  dk exec "$db" psql -X -v ON_ERROR_STOP=1 -U gemba_owner -d gemba -q -c \
    "begin; delete from gl.api_tokens; delete from gl.remote_cache; update gl.connections set token_enc=null, status='disconnected', last_ok_at=null, last_checked_at=null, last_error=null; commit;" ||
    { echo 'STOP: cleanup failed; do not start the app' >&2; exit 1; }

  result=$(dk exec "$db" psql -X -v ON_ERROR_STOP=1 -U gemba_owner -d gemba -At -c \
    "select (select count(*) from gl.api_tokens), (select count(*) from gl.remote_cache), (select count(*) from gl.connections where token_enc is not null or status is distinct from 'disconnected');") ||
    { echo 'STOP: cleanup read-back failed; do not start the app' >&2; exit 1; }
  [ "$result" = '0|0|0' ] || { echo 'STOP: integration state was not cleared; do not start the app' >&2; exit 1; }

  assert_stopped || { echo 'STOP: app state changed; investigate before starting' >&2; exit 1; }
  dk start "$app" >/dev/null
  echo 'OK: restore and cleanup verified; app started with the integration disconnected'
)
```

Before the stop step, a failed preflight leaves the app unchanged. Once stopped, if the restore, cleanup or read-back fails, keep the app stopped and fix the cause before rerunning the entire block with the same verified target and dump. Do not run a standalone start or follow up with a non-transactional restore. If the state check reports an unexpected start, stop the verified app and investigate what restarted it. Check app health after a successful start; reconnect only after independently verifying the intended peer.

The database roles `gl_app` and `gemba_app` are not part of a dump. On a fresh Compose installation they are created automatically when the database volume is first initialised; without Docker, create them first as described in [Installation](../guide/install.md#running-without-docker-existing-pc-or-nas).

Unlike the in-app restore, a database dump also contains sign-in sessions, so people stay signed in.

## Instance id

Every installation has a random `instanceId`. A connected Inventory Hub uses it to tell installations apart.

| Situation | What to do |
|---|---|
| Restore onto the same installation, or move it to a new machine that replaces the old one | Keep the restored installation ID. Existing references keep their identity, but neither link reactivates automatically. Re-enter the Inventory Hub read key, verify the intended peer, then issue a new GembaLoop read key. |
| Clone: the restored copy will run **alongside** the original (test environment, second site) | Regenerate the id on the copy: Settings → Organisation → Installation identity → **Regenerate id**, then type `REGENERATE` |

After regenerating, the other system sees a different installation and has to reconnect and re-create its mappings explicitly. Nothing is carried over by name.

## Rehearsing a restore

- The dry-run in Settings → Backup is the quickest check: it runs the real restore and rolls it back.
- For a full rehearsal, start a second, isolated stack and restore into it. Use a different Compose project name and port so that it gets its own volumes, for example `GL_PORT=3100 docker compose -p gemba-restore-test up -d --build`, and remove it afterwards with `docker compose -p gemba-restore-test down -v`.

## Related documents

- [Installation](../guide/install.md)
- [Configuration](../guide/configuration.md)
- [Troubleshooting](troubleshooting.md)
- [Database](../architecture/database.md)
