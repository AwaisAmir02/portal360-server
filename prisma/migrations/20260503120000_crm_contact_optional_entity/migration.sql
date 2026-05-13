-- Allow directory (standalone) contacts with no entity.
ALTER TABLE "CrmContactV2" DROP CONSTRAINT IF EXISTS "CrmContactV2_entityId_fkey";
ALTER TABLE "CrmContactV2" ALTER COLUMN "entityId" DROP NOT NULL;
DO $$ BEGIN
ALTER TABLE "CrmContactV2" ADD CONSTRAINT "CrmContactV2_entityId_fkey"
  FOREIGN KEY ("entityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

CREATE INDEX IF NOT EXISTS "CrmContactV2_clientId_entityId_idx" ON "CrmContactV2"("clientId", "entityId");
