-- AlterTable
ALTER TABLE "CrmEntityV2" ADD COLUMN "xeroContactId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmEntityV2_clientId_xeroContactId_idx" ON "CrmEntityV2"("clientId", "xeroContactId");
