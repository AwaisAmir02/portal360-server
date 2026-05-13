-- CRM entity invite flow (public token link)
-- Uses DO blocks for idempotency / older Postgres compatibility.

DO $$
BEGIN
  IF to_regclass('public."CrmEntityInviteV2"') IS NULL THEN
    EXECUTE '
      CREATE TABLE "CrmEntityInviteV2" (
        "id" TEXT NOT NULL,
        "clientId" TEXT NOT NULL,
        "clientRecordId" TEXT,
        "seedParentEntityId" TEXT,
        "email" TEXT NOT NULL,
        "token" TEXT NOT NULL,
        "expiresAt" TIMESTAMP(3) NOT NULL,
        "acceptedAt" TIMESTAMP(3),
        "payload" JSONB,
        "createdById" TEXT NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "CrmEntityInviteV2_pkey" PRIMARY KEY ("id")
      )
    ';
  END IF;
END $$;

-- Uniques / indexes
DO $$
BEGIN
  BEGIN
    EXECUTE 'CREATE UNIQUE INDEX "CrmEntityInviteV2_token_key" ON "CrmEntityInviteV2"("token")';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  BEGIN
    EXECUTE 'CREATE INDEX "CrmEntityInviteV2_clientId_email_idx" ON "CrmEntityInviteV2"("clientId","email")';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  BEGIN
    EXECUTE 'CREATE INDEX "CrmEntityInviteV2_clientId_expiresAt_idx" ON "CrmEntityInviteV2"("clientId","expiresAt")';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  BEGIN
    EXECUTE 'CREATE INDEX "CrmEntityInviteV2_token_idx" ON "CrmEntityInviteV2"("token")';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;

-- Foreign keys (best-effort; tolerate existing constraints)
DO $$
BEGIN
  BEGIN
    EXECUTE '
      ALTER TABLE "CrmEntityInviteV2"
      ADD CONSTRAINT "CrmEntityInviteV2_clientId_fkey"
      FOREIGN KEY ("clientId") REFERENCES "Client"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
    ';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  -- `CrmClientRecordV2` may be created by a later migration in some environments.
  IF to_regclass('public."CrmClientRecordV2"') IS NOT NULL THEN
    BEGIN
      EXECUTE '
        ALTER TABLE "CrmEntityInviteV2"
        ADD CONSTRAINT "CrmEntityInviteV2_clientRecordId_fkey"
        FOREIGN KEY ("clientRecordId") REFERENCES "CrmClientRecordV2"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
      ';
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;

  BEGIN
    EXECUTE '
      ALTER TABLE "CrmEntityInviteV2"
      ADD CONSTRAINT "CrmEntityInviteV2_seedParentEntityId_fkey"
      FOREIGN KEY ("seedParentEntityId") REFERENCES "CrmEntityV2"("id")
      ON DELETE SET NULL ON UPDATE CASCADE
    ';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  BEGIN
    EXECUTE '
      ALTER TABLE "CrmEntityInviteV2"
      ADD CONSTRAINT "CrmEntityInviteV2_createdById_fkey"
      FOREIGN KEY ("createdById") REFERENCES "User"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE
    ';
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;

