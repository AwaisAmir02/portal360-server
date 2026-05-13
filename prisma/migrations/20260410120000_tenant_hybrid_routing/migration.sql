-- CreateEnum
DO $$ BEGIN
CREATE TYPE "TenantRoutingMode" AS ENUM ('SHARED', 'DEDICATED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "TenantDeployment" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "routingMode" "TenantRoutingMode" NOT NULL DEFAULT 'SHARED',
    "dedicatedDatabaseUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantDeployment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "TenantDeployment_clientId_key" ON "TenantDeployment"("clientId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TenantDeployment_routingMode_idx" ON "TenantDeployment"("routingMode");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "TenantDeployment" ADD CONSTRAINT "TenantDeployment_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- Backfill: one SHARED row per existing client (idempotent)
INSERT INTO "TenantDeployment" ("id", "clientId", "routingMode", "dedicatedDatabaseUrl", "createdAt", "updatedAt")
SELECT
  'td_' || c."id",
  c."id",
  'SHARED',
  NULL,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Client" c
WHERE NOT EXISTS (
  SELECT 1 FROM "TenantDeployment" t WHERE t."clientId" = c."id"
);

-- SyncedExternalRecord: list queries ordered by updatedAt
CREATE INDEX IF NOT EXISTS "SyncedExternalRecord_clientId_provider_resourceType_updatedAt_idx" ON "SyncedExternalRecord"("clientId", "provider", "resourceType", "updatedAt");
