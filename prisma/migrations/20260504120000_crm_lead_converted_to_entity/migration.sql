-- Link converted leads to the CRM entity created on first convert (idempotent re-convert).
ALTER TABLE "CrmLead" ADD COLUMN "convertedToEntityId" TEXT;

CREATE INDEX IF NOT EXISTS "CrmLead_convertedToEntityId_idx" ON "CrmLead"("convertedToEntityId");

DO $$ BEGIN
ALTER TABLE "CrmLead" ADD CONSTRAINT "CrmLead_convertedToEntityId_fkey" FOREIGN KEY ("convertedToEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
