#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

# Hardcoded target/source URLs (requested). Can be overridden via env for emergency rotation/testing.
# IMPORTANT: Azure usernames contain `@` (user@server) and must be URL-encoded as `%40`.
DEFAULT_DATABASE_URL="postgresql://portaladmin%40portal360v2sql:TestTest12345@portal360v2sql.postgres.database.azure.com:5432/postgres?sslmode=require"
DEFAULT_OLD_DATABASE_URL="postgresql://neondb_owner:npg_qWLP7QFJlB9V@ep-lingering-credit-anqfcsj3-pooler.c-6.us-east-1.aws.neon.tech/neondb?sslmode=require"
DATABASE_URL="${DATABASE_URL:-${DEFAULT_DATABASE_URL}}"
OLD_DATABASE_URL="${OLD_DATABASE_URL:-${DEFAULT_OLD_DATABASE_URL}}"

# Runtime toggles (safe defaults)
BACKUP_BEFORE_IMPORT="${BACKUP_BEFORE_IMPORT:-1}"      # 1=create pre-import backup of Azure
ALLOW_NON_EMPTY_TARGET="${ALLOW_NON_EMPTY_TARGET:-0}"  # 1=allow truncating existing Azure data
ATOMIC_IMPORT="${ATOMIC_IMPORT:-1}"                    # 1=wrap import in single transaction
RUN_ANALYZE_AFTER_IMPORT="${RUN_ANALYZE_AFTER_IMPORT:-1}"

RUN_ID="$(date '+%Y%m%d_%H%M%S')"
LOG_DIR="${ROOT_DIR}/logs/db-migration"
BACKUP_DIR="${ROOT_DIR}/backups/db-migration"
mkdir -p "${LOG_DIR}" "${BACKUP_DIR}"
LOG_FILE="${LOG_DIR}/neon-to-azure-${RUN_ID}.log"

exec > >(tee -a "${LOG_FILE}") 2>&1

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

die() {
  log "ERROR: $*"
  exit 1
}

on_error() {
  local exit_code="$?"
  local line_no="${1:-unknown}"
  log "ERROR: Failed at line ${line_no} (exit code ${exit_code})."
  log "ERROR: Check log file: ${LOG_FILE}"
  exit "${exit_code}"
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Missing required command: $1"
}

mask_url() {
  printf '%s' "$1" | sed -E 's#(postgres(ql)?://).+@#\1***:***@#'
}

probe_conn() {
  local db_url="$1"
  psql "${db_url}" -v ON_ERROR_STOP=1 -Atqc "SELECT current_database() || '|' || current_user;"
}

probe_conn_safe() {
  local db_url="$1"
  local out_file="$2"
  local err_file="$3"
  local status=0

  trap - ERR
  set +e
  psql "${db_url}" -v ON_ERROR_STOP=1 -Atqc "SELECT current_database() || '|' || current_user;" >"${out_file}" 2>"${err_file}"
  status="$?"
  set -e
  trap 'on_error $LINENO' ERR

  return "${status}"
}

derive_plain_user_url() {
  local db_url="$1"
  node -e '
const raw = process.argv[1];
try {
  const u = new URL(raw);
  const user = decodeURIComponent(u.username);
  if (!user.includes("@")) {
    process.exit(0);
  }
  u.username = user.split("@")[0];
  process.stdout.write(u.toString());
} catch {
  process.exit(0);
}
' "${db_url}" 2>/dev/null || true
}

trap 'on_error $LINENO' ERR

export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-15}"
export PGTZ=UTC

log "Starting Neon -> Azure migration"
log "Log file: ${LOG_FILE}"
log "Source (Neon): $(mask_url "${OLD_DATABASE_URL}")"
log "Target (Azure): $(mask_url "${DATABASE_URL}")"

require_cmd psql
require_cmd pg_dump
require_cmd npx

[[ -n "${DATABASE_URL}" ]] || die "DATABASE_URL is empty."
[[ -n "${OLD_DATABASE_URL}" ]] || die "OLD_DATABASE_URL is empty."
[[ "${DATABASE_URL}" != "${OLD_DATABASE_URL}" ]] || die "Source and target DB URLs are identical. Aborting."

log "Step 0/4: Testing database connections"
SOURCE_INFO="$(probe_conn "${OLD_DATABASE_URL}")"

TARGET_TMP_ERR="$(mktemp)"
TARGET_TMP_OUT="$(mktemp)"
TARGET_INFO=""
if probe_conn_safe "${DATABASE_URL}" "${TARGET_TMP_OUT}" "${TARGET_TMP_ERR}"; then
  TARGET_INFO="$(cat "${TARGET_TMP_OUT}")"
  :
else
  TARGET_ERR="$(cat "${TARGET_TMP_ERR}")"
  ALT_DATABASE_URL="$(derive_plain_user_url "${DATABASE_URL}")"
  if [[ -n "${ALT_DATABASE_URL}" && "${ALT_DATABASE_URL}" != "${DATABASE_URL}" ]]; then
    log "Primary Azure auth failed. Retrying with username stripped to plain admin login."
    if probe_conn_safe "${ALT_DATABASE_URL}" "${TARGET_TMP_OUT}" "${TARGET_TMP_ERR}"; then
      TARGET_INFO="$(cat "${TARGET_TMP_OUT}")"
      DATABASE_URL="${ALT_DATABASE_URL}"
      log "Azure connection succeeded with plain admin username format."
    else
      TARGET_ERR="$(cat "${TARGET_TMP_ERR}")"
    fi
  fi
  if [[ -z "${TARGET_INFO}" ]]; then
    rm -f "${TARGET_TMP_ERR}"
    rm -f "${TARGET_TMP_OUT}"
    if printf '%s' "${TARGET_ERR}" | grep -qi "password authentication failed"; then
      die "Azure authentication failed. Verify admin username and password in Azure portal (Flexible Server -> Overview -> Administrator login), then update DATABASE_URL."
    fi
    die "Azure connection failed: ${TARGET_ERR//$'\n'/ }"
  fi
fi
rm -f "${TARGET_TMP_ERR}"
rm -f "${TARGET_TMP_OUT}"
log "Connected to source: ${SOURCE_INFO}"
log "Connected to target: ${TARGET_INFO}"

log "Step 1/4: Preflight schema safety checks"
TARGET_TABLE_COUNT="$(psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';")"
TARGET_HAS_MIGRATION_TABLE="$(psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT to_regclass('public._prisma_migrations') IS NOT NULL;")"

if [[ "${TARGET_TABLE_COUNT}" -gt 0 && "${TARGET_HAS_MIGRATION_TABLE}" != "t" ]]; then
  die "Target has existing public tables but no _prisma_migrations table. Aborting to avoid duplicate schema/migration conflicts."
fi

log "Step 2/4: Applying Prisma schema via migrate deploy (production-safe)"
DATABASE_URL="${DATABASE_URL}" \
DATABASE_MIGRATION_URL="${DATABASE_URL}" \
  npx prisma migrate deploy --config prisma.config.ts
log "Prisma migrations applied successfully."

TARGET_EST_ROWS_BEFORE="$(psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT COALESCE(SUM(n_live_tup), 0)::bigint FROM pg_stat_user_tables WHERE schemaname='public' AND relname <> '_prisma_migrations';")"
TRUNCATE_SQL=""

if [[ "${TARGET_EST_ROWS_BEFORE}" != "0" ]]; then
  log "Target appears to contain existing data (estimated rows: ${TARGET_EST_ROWS_BEFORE})."
  if [[ "${ALLOW_NON_EMPTY_TARGET}" != "1" ]]; then
    die "Refusing to import into non-empty target. Set ALLOW_NON_EMPTY_TARGET=1 to truncate target data before import."
  fi
  TRUNCATE_SQL="$(psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc "
    SELECT CASE
      WHEN COUNT(*) = 0 THEN ''
      ELSE 'TRUNCATE TABLE ' ||
           STRING_AGG(FORMAT('%I.%I', schemaname, tablename), ', ' ORDER BY tablename) ||
           ' RESTART IDENTITY CASCADE;'
      END
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename <> '_prisma_migrations';
  ")"
  log "Prepared target truncate statement."
fi

if [[ "${BACKUP_BEFORE_IMPORT}" == "1" ]]; then
  PREIMPORT_BACKUP="${BACKUP_DIR}/azure-preimport-${RUN_ID}.dump"
  log "Step 3/4: Creating pre-import backup of target -> ${PREIMPORT_BACKUP}"
  pg_dump "${DATABASE_URL}" \
    --format=custom \
    --file="${PREIMPORT_BACKUP}" \
    --no-owner \
    --no-privileges
  log "Pre-import backup completed."
else
  log "Step 3/4: Skipping pre-import backup (BACKUP_BEFORE_IMPORT=${BACKUP_BEFORE_IMPORT})."
fi

log "Step 4/4: Importing data (pg_dump --data-only) from Neon to Azure"
log "Import mode: session_replication_role=replica, ON_ERROR_STOP=1, ATOMIC_IMPORT=${ATOMIC_IMPORT}"

PSQL_IMPORT_ARGS=(-v ON_ERROR_STOP=1)
if [[ "${ATOMIC_IMPORT}" == "1" ]]; then
  PSQL_IMPORT_ARGS+=(--single-transaction)
fi

{
  echo "SET statement_timeout = 0;"
  echo "SET lock_timeout = 0;"
  echo "SET idle_in_transaction_session_timeout = 0;"
  echo "SET synchronous_commit = off;"
  echo "SET session_replication_role = replica;"
  if [[ -n "${TRUNCATE_SQL}" ]]; then
    echo "${TRUNCATE_SQL}"
  fi

  pg_dump "${OLD_DATABASE_URL}" \
    --data-only \
    --no-owner \
    --no-privileges \
    --exclude-table=public._prisma_migrations \
    --exclude-table-data=public._prisma_migrations \
    --verbose

  echo "SET session_replication_role = DEFAULT;"
} | psql "${DATABASE_URL}" "${PSQL_IMPORT_ARGS[@]}"

if [[ "${RUN_ANALYZE_AFTER_IMPORT}" == "1" ]]; then
  log "Running ANALYZE on target for post-import query performance."
  psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -c "ANALYZE;"
fi

SOURCE_TABLES="$(psql "${OLD_DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> '_prisma_migrations';")"
TARGET_TABLES="$(psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> '_prisma_migrations';")"
SOURCE_ROWS_EST="$(psql "${OLD_DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT COALESCE(SUM(n_live_tup), 0)::bigint FROM pg_stat_user_tables WHERE schemaname='public' AND relname <> '_prisma_migrations';")"
TARGET_ROWS_EST="$(psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT COALESCE(SUM(n_live_tup), 0)::bigint FROM pg_stat_user_tables WHERE schemaname='public' AND relname <> '_prisma_migrations';")"

log "Summary: source tables=${SOURCE_TABLES}, target tables=${TARGET_TABLES}"
log "Summary (estimated rows): source=${SOURCE_ROWS_EST}, target=${TARGET_ROWS_EST}"
log "Migration finished successfully."
log "Full run log: ${LOG_FILE}"
