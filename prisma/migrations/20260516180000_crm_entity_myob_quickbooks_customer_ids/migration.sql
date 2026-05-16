-- CRM entity integration IDs (MYOB / QuickBooks) — referenced by crm-v2 sync and entity create.

ALTER TABLE "CrmEntityV2"
  ADD COLUMN IF NOT EXISTS "myobCustomerId" TEXT,
  ADD COLUMN IF NOT EXISTS "quickbooksCustomerId" TEXT;

CREATE INDEX IF NOT EXISTS "CrmEntityV2_clientId_myobCustomerId_idx"
  ON "CrmEntityV2"("clientId", "myobCustomerId");

CREATE INDEX IF NOT EXISTS "CrmEntityV2_clientId_quickbooksCustomerId_idx"
  ON "CrmEntityV2"("clientId", "quickbooksCustomerId");
