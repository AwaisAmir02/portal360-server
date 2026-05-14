-- Integration sync tracking: entity ID mapping + sync audit log + XPM enum value.
-- Idempotent: safe if tables or enum value already exist on the database.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'IntegrationProvider'
      AND e.enumlabel = 'XPM'
  ) THEN
    ALTER TYPE "IntegrationProvider" ADD VALUE 'XPM';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "IntegrationEntityMapping" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "provider" "IntegrationProvider" NOT NULL,
    "portalEntityType" TEXT NOT NULL,
    "portalEntityId" TEXT NOT NULL,
    "externalEntityType" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "syncDirection" TEXT NOT NULL DEFAULT 'bidirectional',
    "syncStatus" TEXT NOT NULL DEFAULT 'synced',
    "lastSyncedAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IntegrationEntityMapping_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "IntegrationSyncLog" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "provider" "IntegrationProvider" NOT NULL,
    "syncDirection" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "operation" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "requestPayload" JSONB,
    "responsePayload" JSONB,
    "errorMessage" TEXT,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "triggeredBy" TEXT,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrationSyncLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "IntegrationEntityMapping_clientId_provider_portalEntityType_portalEntityId_key" ON "IntegrationEntityMapping"("clientId", "provider", "portalEntityType", "portalEntityId");

CREATE UNIQUE INDEX IF NOT EXISTS "IntegrationEntityMapping_clientId_provider_externalEntityType_externalId_key" ON "IntegrationEntityMapping"("clientId", "provider", "externalEntityType", "externalId");

CREATE INDEX IF NOT EXISTS "IntegrationEntityMapping_clientId_provider_portalEntityType_idx" ON "IntegrationEntityMapping"("clientId", "provider", "portalEntityType");

CREATE INDEX IF NOT EXISTS "IntegrationEntityMapping_clientId_provider_externalEntityType_idx" ON "IntegrationEntityMapping"("clientId", "provider", "externalEntityType");

CREATE INDEX IF NOT EXISTS "IntegrationEntityMapping_clientId_provider_syncStatus_idx" ON "IntegrationEntityMapping"("clientId", "provider", "syncStatus");

CREATE INDEX IF NOT EXISTS "IntegrationSyncLog_clientId_provider_createdAt_idx" ON "IntegrationSyncLog"("clientId", "provider", "createdAt");

CREATE INDEX IF NOT EXISTS "IntegrationSyncLog_clientId_provider_entityType_idx" ON "IntegrationSyncLog"("clientId", "provider", "entityType");

CREATE INDEX IF NOT EXISTS "IntegrationSyncLog_clientId_provider_status_idx" ON "IntegrationSyncLog"("clientId", "provider", "status");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'IntegrationEntityMapping_clientId_fkey'
  ) THEN
    ALTER TABLE "IntegrationEntityMapping" ADD CONSTRAINT "IntegrationEntityMapping_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'IntegrationSyncLog_clientId_fkey'
  ) THEN
    ALTER TABLE "IntegrationSyncLog" ADD CONSTRAINT "IntegrationSyncLog_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
