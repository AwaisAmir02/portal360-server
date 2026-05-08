-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmCustomFieldType" AS ENUM ('TEXT', 'NUMBER', 'BOOLEAN', 'DROPDOWN');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmCustomFieldResourceType" AS ENUM ('LEAD', 'CONTACT', 'CLIENT');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AlterTable
ALTER TABLE "CrmLead" ADD COLUMN     "isDraft" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "parentLeadId" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmCustomFieldDefinition" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "resourceType" "CrmCustomFieldResourceType" NOT NULL,
    "name" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" "CrmCustomFieldType" NOT NULL,
    "options" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmCustomFieldDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmCustomFieldValue" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "leadId" TEXT,
    "contactId" TEXT,
    "clientEntityId" TEXT,
    "valueString" TEXT,
    "valueNumber" DOUBLE PRECISION,
    "valueBoolean" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmCustomFieldValue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmCustomFieldDefinition_clientId_resourceType_idx" ON "CrmCustomFieldDefinition"("clientId", "resourceType");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CrmCustomFieldDefinition_clientId_resourceType_name_key" ON "CrmCustomFieldDefinition"("clientId", "resourceType", "name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmCustomFieldValue_clientId_fieldId_idx" ON "CrmCustomFieldValue"("clientId", "fieldId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmCustomFieldValue_leadId_idx" ON "CrmCustomFieldValue"("leadId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmCustomFieldValue_contactId_idx" ON "CrmCustomFieldValue"("contactId");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmLead" ADD CONSTRAINT "CrmLead_parentLeadId_fkey" FOREIGN KEY ("parentLeadId") REFERENCES "CrmLead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldDefinition" ADD CONSTRAINT "CrmCustomFieldDefinition_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldValue" ADD CONSTRAINT "CrmCustomFieldValue_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldValue" ADD CONSTRAINT "CrmCustomFieldValue_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "CrmCustomFieldDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldValue" ADD CONSTRAINT "CrmCustomFieldValue_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "CrmLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- RenameIndex
ALTER INDEX IF EXISTS "ExternalContactMapping_clientId_provider_resourceType_externalI" RENAME TO "ExternalContactMapping_clientId_provider_resourceType_exter_key";

-- RenameIndex
ALTER INDEX IF EXISTS "SyncedExternalRecord_clientId_provider_resourceType_externalId_" RENAME TO "SyncedExternalRecord_clientId_provider_resourceType_externa_key";
