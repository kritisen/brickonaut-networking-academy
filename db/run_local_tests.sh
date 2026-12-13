#!/usr/bin/env bash
# Run db/migrations/001_init.sql (twice: it must be re-runnable) and db/test_rls.sql against a THROWAWAY local
# Postgres cluster (temp dir, Unix socket only, no TCP, deleted afterwards), with db/local_shim.sql standing in
# for Neon's roles, auth.user_id() and neon_auth tables. No Neon account or network needed.
# Usage: db/run_local_tests.sh            (needs initdb / pg_ctl / psql; PG_BIN=/path/to/bin to pick a version)
set -euo pipefail
cd "$(dirname "$0")/.."
PG_BIN="${PG_BIN:-$(dirname "$(command -v initdb || echo /opt/homebrew/opt/postgresql@17/bin/initdb)")}"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/bna-pg-XXXXXX")"
PORT=$((55000 + RANDOM % 1000))
cleanup() { "$PG_BIN/pg_ctl" -D "$TMP/data" stop -m fast >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap cleanup EXIT
"$PG_BIN/initdb" -D "$TMP/data" -U owner --auth=trust >/dev/null
"$PG_BIN/pg_ctl" -D "$TMP/data" -o "-p $PORT -k $TMP -c listen_addresses=''" -l "$TMP/log" -w start >/dev/null
psql() { "$PG_BIN/psql" -h "$TMP" -p "$PORT" -U owner -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
"$PG_BIN/postgres" --version
psql -f db/local_shim.sql
psql -f db/migrations/001_init.sql
psql -f db/migrations/001_init.sql          # idempotent re-run
# Minimal grants, read from the catalog: players hold no table privilege in schema app, and exactly these functions
# are executable (guests: leaderboard only).
tables="$(psql -At -c "select count(*) from information_schema.role_table_grants where table_schema = 'app' and grantee in ('authenticated', 'anonymous', 'PUBLIC')")"
[ "$tables" = "0" ] || { psql -c "select grantee, table_name, privilege_type from information_schema.role_table_grants where table_schema = 'app' and grantee in ('authenticated', 'anonymous', 'PUBLIC')"; echo "FAIL: players hold $tables table privileges in schema app"; exit 1; }
fns() { psql -At -c "select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and has_function_privilege('$1', p.oid, 'execute')"; }
want_auth="delete_my_account,export_my_data,get_profile,leaderboard,load_game,save_game,save_profile,submit_score"
[ "$(fns authenticated)" = "$want_auth" ] || { echo "FAIL: authenticated can execute: $(fns authenticated) (want $want_auth)"; exit 1; }
[ "$(fns anonymous)" = "leaderboard" ] || { echo "FAIL: anonymous can execute: $(fns anonymous) (want leaderboard)"; exit 1; }
priv() { psql -At -c "select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app_private' and has_function_privilege('$1', p.oid, 'execute')"; }
[ "$(priv authenticated)" = "current_user_id" ] || { echo "FAIL: authenticated can execute in app_private: $(priv authenticated) (want current_user_id)"; exit 1; }
[ -z "$(priv anonymous)" ] || { echo "FAIL: anonymous can execute in app_private: $(priv anonymous)"; exit 1; }
[ "$(psql -At -c "select has_schema_privilege('anonymous', 'app_private', 'usage')")" = "f" ] || { echo "FAIL: anonymous has USAGE on app_private"; exit 1; }
echo "  ok grants: no table privileges for players; authenticated → $want_auth (+ app_private.current_user_id for RLS); anonymous → leaderboard"
out="$(psql -f db/test_rls.sql 2>&1)" || { echo "$out"; echo "FAIL: db/test_rls.sql"; exit 1; }
echo "$out" | sed -E 's/^psql:[^ ]+ NOTICE:  /  /'
left="$(psql -At -c 'select count(*) from app.profiles')"
[ "$left" = "0" ] || { echo "FAIL: test_rls.sql left $left profile rows (it must roll back)"; exit 1; }
echo "PASS: migration applied twice, RLS checks passed, nothing left behind"
