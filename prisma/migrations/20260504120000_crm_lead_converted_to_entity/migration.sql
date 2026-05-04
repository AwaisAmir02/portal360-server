-- Link converted leads to the CRM entity created on first convert (idempotent re-convert).
ALTER TABLE "CrmLead" ADD COLUMN "convertedToEntityId" TEXT;

CREATE INDEX "CrmLead_convertedToEntityId_idx" ON "CrmLead"("convertedToEntityId");

ALTER TABLE "CrmLead" ADD CONSTRAINT "CrmLead_convertedToEntityId_fkey" FOREIGN KEY ("convertedToEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
