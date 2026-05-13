-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmLeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'CLOSED_WON', 'CLOSED_LOST');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AlterTable
ALTER TABLE "CrmLead" ADD COLUMN "nextFollowUpAt" TIMESTAMP(3),
ADD COLUMN "lastContactedAt" TIMESTAMP(3),
ADD COLUMN "statusHistory" JSONB;

-- Migrate status TEXT -> enum
ALTER TABLE "CrmLead" ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "CrmLead" ALTER COLUMN "status" TYPE "CrmLeadStatus" USING (
  CASE trim(lower("status"))
    WHEN 'new' THEN 'NEW'::"CrmLeadStatus"
    WHEN 'contacted' THEN 'CONTACTED'::"CrmLeadStatus"
    WHEN 'qualified' THEN 'QUALIFIED'::"CrmLeadStatus"
    WHEN 'proposal' THEN 'PROPOSAL'::"CrmLeadStatus"
    WHEN 'negotiation' THEN 'NEGOTIATION'::"CrmLeadStatus"
    WHEN 'closed_won' THEN 'CLOSED_WON'::"CrmLeadStatus"
    WHEN 'closed_lost' THEN 'CLOSED_LOST'::"CrmLeadStatus"
    ELSE 'NEW'::"CrmLeadStatus"
  END
);

ALTER TABLE "CrmLead" ALTER COLUMN "status" SET DEFAULT 'NEW'::"CrmLeadStatus";

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmLead_clientId_status_idx" ON "CrmLead"("clientId", "status");
