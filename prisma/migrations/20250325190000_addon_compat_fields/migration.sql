ALTER TABLE "AddOn"
ADD COLUMN "code" TEXT,
ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "metadata" JSONB;

UPDATE "AddOn"
SET "code" = lower(regexp_replace("name", '[^a-zA-Z0-9]+', '_', 'g'))
WHERE "code" IS NULL;

ALTER TABLE "AddOn" ALTER COLUMN "code" SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "AddOn_code_key" ON "AddOn"("code");
