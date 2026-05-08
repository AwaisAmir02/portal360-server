-- CreateEnum
DO $$ BEGIN
CREATE TYPE "EmailSyncTimeframe" AS ENUM ('FULL', 'LAST_12_MONTHS', 'LAST_2_YEARS', 'LAST_3_YEARS', 'CUSTOM');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AlterTable
ALTER TABLE "EmailAccount" ADD COLUMN     "allowOrgSend" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "orgVisible" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "orgVisibleClientMapped" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "saveAttachments" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "syncFromDate" TIMESTAMP(3),
ADD COLUMN     "syncTimeframe" "EmailSyncTimeframe" NOT NULL DEFAULT 'LAST_12_MONTHS';
