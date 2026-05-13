-- CreateEnum
DO $$ BEGIN
CREATE TYPE "ExternalMappingStatus" AS ENUM ('PENDING', 'MAPPED', 'IGNORED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "ExternalContactMapping" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "provider" "IntegrationProvider" NOT NULL,
    "resourceType" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "status" "ExternalMappingStatus" NOT NULL DEFAULT 'PENDING',
    "crmLeadId" TEXT,
    "notes" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalContactMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ExternalContactMapping_clientId_provider_resourceType_externalId_key" ON "ExternalContactMapping"("clientId", "provider", "resourceType", "externalId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ExternalContactMapping_clientId_provider_status_idx" ON "ExternalContactMapping"("clientId", "provider", "status");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ExternalContactMapping" ADD CONSTRAINT "ExternalContactMapping_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ExternalContactMapping" ADD CONSTRAINT "ExternalContactMapping_crmLeadId_fkey" FOREIGN KEY ("crmLeadId") REFERENCES "CrmLead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
