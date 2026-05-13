-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmTrustSubTypeV2" AS ENUM ('FAMILY_TRUST', 'UNIT_TRUST', 'DISCRETIONARY_TRUST', 'HYBRID_TRUST', 'BARE_TRUST', 'TESTAMENTARY_TRUST');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AlterTable: CrmEntityV2 - add ausKey, trustSubType, notes
ALTER TABLE "CrmEntityV2"
  ADD COLUMN "ausKey"       TEXT,
  ADD COLUMN "trustSubType" "CrmTrustSubTypeV2",
  ADD COLUMN "notes"        TEXT;

-- AlterTable: CrmContactV2 - add notes
ALTER TABLE "CrmContactV2"
  ADD COLUMN "notes" TEXT;

-- AlterTable: Client - add hourlyRate, clientAlert
ALTER TABLE "Client"
  ADD COLUMN "hourlyRate"   DECIMAL(10,2),
  ADD COLUMN "clientAlert"  TEXT;
