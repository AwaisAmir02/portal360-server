-- CRM entity link on communication + portal calls. Idempotent for partial applies.

ALTER TABLE "CommunicationFile" ADD COLUMN IF NOT EXISTS "crmEntityId" TEXT;

ALTER TABLE "CommunicationFolder" ADD COLUMN IF NOT EXISTS "crmEntityId" TEXT;

ALTER TABLE "PortalCallLog" ADD COLUMN IF NOT EXISTS "crmEntityId" TEXT;

CREATE INDEX IF NOT EXISTS "CommunicationFile_clientId_crmEntityId_createdAt_idx" ON "CommunicationFile"("clientId", "crmEntityId", "createdAt");

CREATE INDEX IF NOT EXISTS "CommunicationFolder_clientId_crmEntityId_idx" ON "CommunicationFolder"("clientId", "crmEntityId");

CREATE INDEX IF NOT EXISTS "PortalCallLog_clientId_crmEntityId_startedAt_idx" ON "PortalCallLog"("clientId", "crmEntityId", "startedAt");

DO $$ BEGIN
  ALTER TABLE "CommunicationFolder" ADD CONSTRAINT "CommunicationFolder_crmEntityId_fkey" FOREIGN KEY ("crmEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  ALTER TABLE "CommunicationFile" ADD CONSTRAINT "CommunicationFile_crmEntityId_fkey" FOREIGN KEY ("crmEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  ALTER TABLE "PortalCallLog" ADD CONSTRAINT "PortalCallLog_crmEntityId_fkey" FOREIGN KEY ("crmEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
