#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> Using hardcoded DB URLs (debug mode)"

# 🔥 NEW (Azure)
NEW_DB="postgresql://portaladmin@portal360v2sql:TestTest12345@portal360v2sql.postgres.database.azure.com:5432/postgres?sslmode=require"

# 🔥 OLD (Neon)
OLD_DB="postgresql://neondb_owner:npg_qWLP7QFJlB9V@ep-lingering-credit-anqfcsj3-pooler.c-6.us-east-1.aws.neon.tech/neondb?sslmode=require"

# ==============================
# STEP 0: Test connection
# ==============================

echo "==> Testing Azure connection..."
psql "$NEW_DB" -c "SELECT 1;" || { echo "❌ Azure DB connection failed"; exit 1; }

echo "==> Testing Neon connection..."
psql "$OLD_DB" -c "SELECT 1;" || { echo "❌ Neon DB connection failed"; exit 1; }

# ==============================
# STEP 1: Apply Prisma migrations
# ==============================

echo "==> Step 1/2: prisma migrate deploy -> Azure"
DATABASE_URL="$NEW_DB" npx prisma migrate deploy --config prisma.config.ts

# ==============================
# STEP 2: Copy data
# ==============================

echo "==> Step 2/2: Copying data from Neon -> Azure"

{
  echo "SET session_replication_role = replica;"

  pg_dump "$OLD_DB" \
    --data-only \
    --no-owner \
    --no-privileges \
    --exclude-table=_prisma_migrations

  echo "SET session_replication_role = DEFAULT;"
} | psql "$NEW_DB" -v ON_ERROR_STOP=1

echo "🎉 DONE: Neon → Azure migration complete!"