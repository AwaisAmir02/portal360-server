-- Add crmContactId and clientRecordId to VerifimeOrder (for multi-level verification tracking)
ALTER TABLE "VerifimeOrder"
  ADD COLUMN IF NOT EXISTS "crmContactId"   TEXT,
  ADD COLUMN IF NOT EXISTS "clientRecordId" TEXT;

CREATE INDEX IF NOT EXISTS "VerifimeOrder_clientId_crmContactId_idx"
  ON "VerifimeOrder"("clientId", "crmContactId");

CREATE INDEX IF NOT EXISTS "VerifimeOrder_clientId_clientRecordId_idx"
  ON "VerifimeOrder"("clientId", "clientRecordId");

-- Add clientRecordId to VerifimeClientSchedule (group membership for bulk runs)
ALTER TABLE "VerifimeClientSchedule"
  ADD COLUMN IF NOT EXISTS "clientRecordId" TEXT;

CREATE INDEX IF NOT EXISTS "VerifimeClientSchedule_clientId_clientRecordId_idx"
  ON "VerifimeClientSchedule"("clientId", "clientRecordId");
