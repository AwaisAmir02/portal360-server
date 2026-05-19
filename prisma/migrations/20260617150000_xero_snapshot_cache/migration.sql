-- Migration: xero-snapshot-cache
--
-- Adds the read-through cache layer that protects the Xero API rate budget
-- for the consolidated dashboard.
--
--   XeroResourceCache   — per-(client, tenant, resource, cacheKey) state.
--                         For list resources: holds the If-Modified-Since
--                         cursor (cursorUpdatedDateUTC) and the last fetch
--                         timestamp; payload is null.
--                         For report resources: holds the cached parsed
--                         payload keyed by the report's arguments.
--
--   XeroResourceItem    — per-(client, tenant, resource, externalId) cached
--                         individual records. Mirrors Xero's payloads and
--                         tags them with tenantId so cross-tenant queries
--                         filter cleanly. Top-level columns
--                         (updatedDateUTC, recordDate, status) are mirrored
--                         from the JSON so we can sort and filter without
--                         JSON path scans.
--
-- Note: We use IF NOT EXISTS so environments with partially-applied schema
-- changes (manual DB fixes) don't fail this migration.
--
-- CreateTable
CREATE TABLE IF NOT EXISTS "XeroResourceCache" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "cacheKey" TEXT NOT NULL DEFAULT '',
    "payload" JSONB,
    "cursorUpdatedDateUTC" TIMESTAMP(3),
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "etag" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "XeroResourceCache_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "XeroResourceCache_clientId_tenantId_resource_cacheKey_key"
    ON "XeroResourceCache"("clientId", "tenantId", "resource", "cacheKey");
CREATE INDEX IF NOT EXISTS "XeroResourceCache_clientId_tenantId_idx"
    ON "XeroResourceCache"("clientId", "tenantId");
CREATE INDEX IF NOT EXISTS "XeroResourceCache_fetchedAt_idx"
    ON "XeroResourceCache"("fetchedAt");
CREATE TABLE IF NOT EXISTS "XeroResourceItem" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "updatedDateUTC" TIMESTAMP(3),
    "recordDate" TIMESTAMP(3),
    "status" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "XeroResourceItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "XeroResourceItem_clientId_tenantId_resource_externalId_key"
    ON "XeroResourceItem"("clientId", "tenantId", "resource", "externalId");
CREATE INDEX IF NOT EXISTS "XeroResourceItem_clientId_tenantId_resource_recordDate_idx"
    ON "XeroResourceItem"("clientId", "tenantId", "resource", "recordDate");
CREATE INDEX IF NOT EXISTS "XeroResourceItem_clientId_tenantId_resource_updatedDateUTC_idx"
    ON "XeroResourceItem"("clientId", "tenantId", "resource", "updatedDateUTC");
CREATE INDEX IF NOT EXISTS "XeroResourceItem_clientId_tenantId_resource_status_idx"
    ON "XeroResourceItem"("clientId", "tenantId", "resource", "status");
