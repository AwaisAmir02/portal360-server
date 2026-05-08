-- Repair migration: ensure CRM Client Record V2 tables exist.
-- Some environments have `_prisma_migrations` marked as applied while the tables
-- were never created (or were dropped). This migration is intentionally idempotent.

DO $$
BEGIN
  IF to_regclass('public."CrmClientRecordV2"') IS NULL THEN
    EXECUTE '
      CREATE TABLE "CrmClientRecordV2" (
          "id" TEXT NOT NULL,
          "clientId" TEXT NOT NULL,
          "clientNumber" TEXT,
          "clientName" TEXT NOT NULL,
          "clientType" TEXT NOT NULL,
          "clientStatus" TEXT NOT NULL DEFAULT ''ACTIVE'',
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
    ';
  END IF;
END
$$;

DO $$
BEGIN
  IF to_regclass('public."CrmClientRecordEntityLinkV2"') IS NULL THEN
    EXECUTE '
      CREATE TABLE "CrmClientRecordEntityLinkV2" (
          "id" TEXT NOT NULL,
          "clientId" TEXT NOT NULL,
          "recordId" TEXT NOT NULL,
          "entityId" TEXT NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "CrmClientRecordEntityLinkV2_pkey" PRIMARY KEY ("id")
      );
    ';
  END IF;
END
$$;

DO $$
BEGIN
  IF to_regclass('public."CrmClientRecordContactLinkV2"') IS NULL THEN
    EXECUTE '
      CREATE TABLE "CrmClientRecordContactLinkV2" (
          "id" TEXT NOT NULL,
          "clientId" TEXT NOT NULL,
          "recordId" TEXT NOT NULL,
          "contactId" TEXT NOT NULL,
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "allowedEntityIds" TEXT[],
          CONSTRAINT "CrmClientRecordContactLinkV2_pkey" PRIMARY KEY ("id")
      );
    ';
  END IF;
END
$$;

DO $$
BEGIN
  IF to_regclass('public."CrmClientRecordInviteV2"') IS NULL THEN
    EXECUTE '
      CREATE TABLE "CrmClientRecordInviteV2" (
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
    ';
  END IF;
END
$$;

-- Indexes (idempotent)
DO $$
BEGIN
  BEGIN
    IF to_regclass('public."CrmClientRecordV2_clientId_clientName_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordV2_clientId_clientName_idx" ON "CrmClientRecordV2"("clientId", "clientName");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordV2_clientId_clientNumber_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordV2_clientId_clientNumber_idx" ON "CrmClientRecordV2"("clientId", "clientNumber");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordV2_clientId_clientStatus_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordV2_clientId_clientStatus_idx" ON "CrmClientRecordV2"("clientId", "clientStatus");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordEntityLinkV2_clientId_recordId_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordEntityLinkV2_clientId_recordId_idx" ON "CrmClientRecordEntityLinkV2"("clientId", "recordId");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordEntityLinkV2_clientId_entityId_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordEntityLinkV2_clientId_entityId_idx" ON "CrmClientRecordEntityLinkV2"("clientId", "entityId");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordEntityLinkV2_recordId_entityId_key"') IS NULL THEN
      EXECUTE 'CREATE UNIQUE INDEX "CrmClientRecordEntityLinkV2_recordId_entityId_key" ON "CrmClientRecordEntityLinkV2"("recordId", "entityId");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordContactLinkV2_clientId_recordId_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordContactLinkV2_clientId_recordId_idx" ON "CrmClientRecordContactLinkV2"("clientId", "recordId");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordContactLinkV2_clientId_contactId_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordContactLinkV2_clientId_contactId_idx" ON "CrmClientRecordContactLinkV2"("clientId", "contactId");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordContactLinkV2_recordId_contactId_key"') IS NULL THEN
      EXECUTE 'CREATE UNIQUE INDEX "CrmClientRecordContactLinkV2_recordId_contactId_key" ON "CrmClientRecordContactLinkV2"("recordId", "contactId");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordInviteV2_token_key"') IS NULL THEN
      EXECUTE 'CREATE UNIQUE INDEX "CrmClientRecordInviteV2_token_key" ON "CrmClientRecordInviteV2"("token");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordInviteV2_clientId_email_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordInviteV2_clientId_email_idx" ON "CrmClientRecordInviteV2"("clientId", "email");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordInviteV2_clientId_expiresAt_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordInviteV2_clientId_expiresAt_idx" ON "CrmClientRecordInviteV2"("clientId", "expiresAt");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;

  BEGIN
    IF to_regclass('public."CrmClientRecordInviteV2_token_idx"') IS NULL THEN
      EXECUTE 'CREATE INDEX "CrmClientRecordInviteV2_token_idx" ON "CrmClientRecordInviteV2"("token");';
    END IF;
  EXCEPTION WHEN undefined_table THEN NULL;
  END;
END
$$;

-- Foreign keys (idempotent; only add when referenced tables exist)
DO $$
BEGIN
  IF to_regclass('public."CrmClientRecordV2"') IS NOT NULL THEN
    IF to_regclass('public."Client"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordV2_clientId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordV2" ADD CONSTRAINT "CrmClientRecordV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."CrmContactV2"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordV2_primaryContactId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordV2" ADD CONSTRAINT "CrmClientRecordV2_primaryContactId_fkey" FOREIGN KEY ("primaryContactId") REFERENCES "CrmContactV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."CrmContactV2"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordV2_secondaryContactId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordV2" ADD CONSTRAINT "CrmClientRecordV2_secondaryContactId_fkey" FOREIGN KEY ("secondaryContactId") REFERENCES "CrmContactV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."CrmEntityV2"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordV2_primaryEntityId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordV2" ADD CONSTRAINT "CrmClientRecordV2_primaryEntityId_fkey" FOREIGN KEY ("primaryEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."CrmLead"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordV2_convertedFromLeadId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordV2" ADD CONSTRAINT "CrmClientRecordV2_convertedFromLeadId_fkey" FOREIGN KEY ("convertedFromLeadId") REFERENCES "CrmLead"("id") ON DELETE SET NULL ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."User"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordV2_createdById_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordV2" ADD CONSTRAINT "CrmClientRecordV2_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;';
    END IF;
  END IF;

  IF to_regclass('public."CrmClientRecordEntityLinkV2"') IS NOT NULL THEN
    IF to_regclass('public."Client"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordEntityLinkV2_clientId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordEntityLinkV2" ADD CONSTRAINT "CrmClientRecordEntityLinkV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."CrmClientRecordV2"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordEntityLinkV2_recordId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordEntityLinkV2" ADD CONSTRAINT "CrmClientRecordEntityLinkV2_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "CrmClientRecordV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."CrmEntityV2"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordEntityLinkV2_entityId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordEntityLinkV2" ADD CONSTRAINT "CrmClientRecordEntityLinkV2_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CrmEntityV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
    END IF;
  END IF;

  IF to_regclass('public."CrmClientRecordContactLinkV2"') IS NOT NULL THEN
    IF to_regclass('public."Client"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordContactLinkV2_clientId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordContactLinkV2" ADD CONSTRAINT "CrmClientRecordContactLinkV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."CrmClientRecordV2"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordContactLinkV2_recordId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordContactLinkV2" ADD CONSTRAINT "CrmClientRecordContactLinkV2_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "CrmClientRecordV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."CrmContactV2"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordContactLinkV2_contactId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordContactLinkV2" ADD CONSTRAINT "CrmClientRecordContactLinkV2_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "CrmContactV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
    END IF;
  END IF;

  IF to_regclass('public."CrmClientRecordInviteV2"') IS NOT NULL THEN
    IF to_regclass('public."Client"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordInviteV2_clientId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordInviteV2" ADD CONSTRAINT "CrmClientRecordInviteV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."CrmClientRecordV2"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordInviteV2_recordId_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordInviteV2" ADD CONSTRAINT "CrmClientRecordInviteV2_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "CrmClientRecordV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
    END IF;

    IF to_regclass('public."User"') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'CrmClientRecordInviteV2_createdById_fkey'
    ) THEN
      EXECUTE 'ALTER TABLE "CrmClientRecordInviteV2" ADD CONSTRAINT "CrmClientRecordInviteV2_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;';
    END IF;
  END IF;

  -- Now that `CrmClientRecordV2` exists, ensure entity invites FK is present too.
  IF to_regclass('public."CrmEntityInviteV2"') IS NOT NULL
     AND to_regclass('public."CrmClientRecordV2"') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CrmEntityInviteV2_clientRecordId_fkey')
  THEN
    EXECUTE 'ALTER TABLE "CrmEntityInviteV2" ADD CONSTRAINT "CrmEntityInviteV2_clientRecordId_fkey" FOREIGN KEY ("clientRecordId") REFERENCES "CrmClientRecordV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;';
  END IF;
END
$$;
