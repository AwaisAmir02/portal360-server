-- Move hourlyRate / clientAlert from tenant "Client" to per–CRM-client "CrmEntityV2".

ALTER TABLE "CrmEntityV2"
  ADD COLUMN "hourlyRate" DECIMAL(10,2),
  ADD COLUMN "clientAlert" TEXT;

-- If an old practice-wide hourly rate lived on Client, copy it onto each CRM entity for that tenant.
UPDATE "CrmEntityV2" AS e
SET "hourlyRate" = c."hourlyRate"
FROM "Client" AS c
WHERE c.id = e."clientId"
  AND c."hourlyRate" IS NOT NULL;

ALTER TABLE "Client"
  DROP COLUMN IF EXISTS "hourlyRate",
  DROP COLUMN IF EXISTS "clientAlert";
