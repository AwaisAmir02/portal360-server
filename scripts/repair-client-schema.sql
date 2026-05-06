-- Idempotent: align legacy/partial "Client" table with current Prisma model scalars.
-- Fixes P2022 on client.create when e.g. crmHubPreferences (or older adds) are missing.
-- Prefer: npm run prisma:migrate:deploy on a DB that tracks _prisma_migrations.

ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "industry" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "companySize" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "logo" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "website" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "stripeCustomerId" TEXT;
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "crmHubPreferences" JSONB;
