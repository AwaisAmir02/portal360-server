-- CRM client records (group/household) + invites + link tables.
-- Designed to be safe on drifted DBs (IF NOT EXISTS guards).

-- ── Core tables ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "CrmClientRecordV2" (
  "id" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "clientNumber" TEXT,
  "clientName" TEXT NOT NULL,
  "clientType" TEXT NOT NULL,
  "clientStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
  "statusChangedAt" TIMESTAMP(3),
  "statusChangeReason" TEXT,
  "clientSinceDate" TIMESTAMP(3),
  "clientTier" TEXT,
  "industry" TEXT,
  "tags" JSONB,
  "primaryContactId" TEXT,
  "secondaryContactId" TEXT,
  "primaryEntityId" TEXT,
  "convertedFromLeadId" TEXT,
  "conversionDate" TIMESTAMP(3),
  "profile" JSONB,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CrmClientRecordV2_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CrmClientRecordInviteV2" (
  "id" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "recordId" TEXT,
  "email" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "acceptedAt" TIMESTAMP(3),
  "payload" JSONB,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CrmClientRecordInviteV2_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CrmClientRecordInviteV2_token_key" ON "CrmClientRecordInviteV2"("token");

CREATE TABLE IF NOT EXISTS "CrmClientRecordEntityLinkV2" (
  "id" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "recordId" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CrmClientRecordEntityLinkV2_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CrmClientRecordEntityLinkV2_recordId_entityId_key"
  ON "CrmClientRecordEntityLinkV2"("recordId","entityId");

CREATE TABLE IF NOT EXISTS "CrmClientRecordContactLinkV2" (
  "id" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "recordId" TEXT NOT NULL,
  "contactId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CrmClientRecordContactLinkV2_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CrmClientRecordContactLinkV2_recordId_contactId_key"
  ON "CrmClientRecordContactLinkV2"("recordId","contactId");

-- ── Indexes (guarded; some Postgres variants don't accept IF NOT EXISTS) ──────
DO $$
BEGIN
  IF to_regclass('public."CrmClientRecordV2_clientId_clientName_idx"') IS NULL THEN
    CREATE INDEX "CrmClientRecordV2_clientId_clientName_idx" ON "CrmClientRecordV2"("clientId","clientName");
  END IF;
  IF to_regclass('public."CrmClientRecordV2_clientId_clientNumber_idx"') IS NULL THEN
    CREATE INDEX "CrmClientRecordV2_clientId_clientNumber_idx" ON "CrmClientRecordV2"("clientId","clientNumber");
  END IF;
  IF to_regclass('public."CrmClientRecordV2_clientId_clientStatus_idx"') IS NULL THEN
    CREATE INDEX "CrmClientRecordV2_clientId_clientStatus_idx" ON "CrmClientRecordV2"("clientId","clientStatus");
  END IF;
  IF to_regclass('public."CrmClientRecordInviteV2_clientId_email_idx"') IS NULL THEN
    CREATE INDEX "CrmClientRecordInviteV2_clientId_email_idx" ON "CrmClientRecordInviteV2"("clientId","email");
  END IF;
  IF to_regclass('public."CrmClientRecordInviteV2_clientId_expiresAt_idx"') IS NULL THEN
    CREATE INDEX "CrmClientRecordInviteV2_clientId_expiresAt_idx" ON "CrmClientRecordInviteV2"("clientId","expiresAt");
  END IF;
  IF to_regclass('public."CrmClientRecordEntityLinkV2_clientId_recordId_idx"') IS NULL THEN
    CREATE INDEX "CrmClientRecordEntityLinkV2_clientId_recordId_idx" ON "CrmClientRecordEntityLinkV2"("clientId","recordId");
  END IF;
  IF to_regclass('public."CrmClientRecordEntityLinkV2_clientId_entityId_idx"') IS NULL THEN
    CREATE INDEX "CrmClientRecordEntityLinkV2_clientId_entityId_idx" ON "CrmClientRecordEntityLinkV2"("clientId","entityId");
  END IF;
  IF to_regclass('public."CrmClientRecordContactLinkV2_clientId_recordId_idx"') IS NULL THEN
    CREATE INDEX "CrmClientRecordContactLinkV2_clientId_recordId_idx" ON "CrmClientRecordContactLinkV2"("clientId","recordId");
  END IF;
  IF to_regclass('public."CrmClientRecordContactLinkV2_clientId_contactId_idx"') IS NULL THEN
    CREATE INDEX "CrmClientRecordContactLinkV2_clientId_contactId_idx" ON "CrmClientRecordContactLinkV2"("clientId","contactId");
  END IF;
END
$$;

-- ── Foreign keys (best-effort; tolerate drift) ───────────────────────────────
DO $$
BEGIN
  IF to_regclass('public."Client"') IS NOT NULL THEN
    BEGIN
      ALTER TABLE "CrmClientRecordV2"
        ADD CONSTRAINT "CrmClientRecordV2_clientId_fkey"
        FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL; END;

    BEGIN
      ALTER TABLE "CrmClientRecordInviteV2"
        ADD CONSTRAINT "CrmClientRecordInviteV2_clientId_fkey"
        FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL; END;

    BEGIN
      ALTER TABLE "CrmClientRecordEntityLinkV2"
        ADD CONSTRAINT "CrmClientRecordEntityLinkV2_clientId_fkey"
        FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL; END;

    BEGIN
      ALTER TABLE "CrmClientRecordContactLinkV2"
        ADD CONSTRAINT "CrmClientRecordContactLinkV2_clientId_fkey"
        FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END
$$;

-- ── EngagementService: add package + notes columns ───────────────────────────
DO $$
BEGIN
  IF to_regclass('public."EngagementService"') IS NOT NULL THEN
    ALTER TABLE "EngagementService"
      ADD COLUMN IF NOT EXISTS "packageId" TEXT,
      ADD COLUMN IF NOT EXISTS "notes" TEXT;
    IF to_regclass('public."EngagementService_packageId_idx"') IS NULL THEN
      CREATE INDEX "EngagementService_packageId_idx" ON "EngagementService"("packageId");
    END IF;
  END IF;
END
$$;

