-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmEntityTypeV2" AS ENUM ('COMPANY', 'INDIVIDUAL', 'TRUST');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmEntityStatusV2" AS ENUM ('ACTIVE', 'INACTIVE');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmBasFrequencyV2" AS ENUM ('MONTHLY', 'QUARTERLY', 'ANNUALLY');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmOwnershipOwnerTypeV2" AS ENUM ('CONTACT', 'ENTITY');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmActivityTypeV2" AS ENUM ('TASK', 'MEETING', 'NOTE', 'EMAIL_LOG');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmActivityStatusV2" AS ENUM ('OPEN', 'COMPLETED', 'CANCELED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmCustomFieldAttachToV2" AS ENUM ('ENTITY', 'CONTACT');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "CrmCustomFieldTypeV2" AS ENUM ('TEXT', 'NUMBER', 'DROPDOWN', 'BOOLEAN');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmEntityV2" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "entityName" TEXT NOT NULL,
    "tradingName" TEXT,
    "entityType" "CrmEntityTypeV2" NOT NULL,
    "companyCategory" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'AUD',
    "description" TEXT,
    "status" "CrmEntityStatusV2" NOT NULL DEFAULT 'ACTIVE',
    "abn" TEXT,
    "acn" TEXT,
    "tfn" TEXT,
    "payg" TEXT,
    "incorporationDate" TIMESTAMP(3),
    "street" TEXT,
    "suburb" TEXT,
    "state" TEXT,
    "postcode" TEXT,
    "country" TEXT NOT NULL DEFAULT 'Australia',
    "financialYearStart" TIMESTAMP(3),
    "financialYearEnd" TIMESTAMP(3),
    "financialYearType" TEXT DEFAULT 'Standard (1 Jul – 30 Jun)',
    "bankName" TEXT,
    "accountName" TEXT,
    "bsb" TEXT,
    "accountNumber" TEXT,
    "basEnabled" BOOLEAN NOT NULL DEFAULT false,
    "basFrequency" "CrmBasFrequencyV2",
    "basRegistrationDate" TIMESTAMP(3),
    "asicRegistrationDate" TIMESTAMP(3),
    "asicLastRenewalDate" TIMESTAMP(3),
    "asicNextRenewalDate" TIMESTAMP(3),
    "asicRenewalDate" TIMESTAMP(3),
    "payrollEnabled" BOOLEAN NOT NULL DEFAULT false,
    "payrollState" TEXT,
    "payrollNumber" TEXT,
    "workcoverEnabled" BOOLEAN NOT NULL DEFAULT false,
    "workcoverState" TEXT,
    "workcoverPolicyNumber" TEXT,
    "payrollTaxState" TEXT,
    "payrollTaxNumber" TEXT,
    "workCoverState" TEXT,
    "workCoverPolicyNumber" TEXT,
    "shareClass" TEXT,
    "totalShares" INTEGER,
    "paidUpValue" DECIMAL(18,2),
    "parentEntityId" TEXT,
    "createdById" TEXT NOT NULL,
    "tenantId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmEntityV2_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmContactV2" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "role" TEXT,
    "tfn" TEXT,
    "din" TEXT,
    "isPrimaryContact" BOOLEAN NOT NULL DEFAULT false,
    "hasPortalAccess" BOOLEAN NOT NULL DEFAULT false,
    "portalPassword" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmContactV2_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmOwnershipV2" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "ownerType" "CrmOwnershipOwnerTypeV2" NOT NULL,
    "ownerContactId" TEXT,
    "ownerEntityId" TEXT,
    "ownershipPercentage" DECIMAL(5,2),
    "percentage" DECIMAL(5,2),
    "shares" INTEGER,
    "shareClass" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmOwnershipV2_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmActivityV2" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "contactId" TEXT,
    "type" "CrmActivityTypeV2" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "dueDate" TIMESTAMP(3),
    "notes" TEXT,
    "meetingDate" TIMESTAMP(3),
    "subject" TEXT,
    "body" TEXT,
    "content" TEXT,
    "status" "CrmActivityStatusV2" NOT NULL DEFAULT 'OPEN',
    "happenedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmActivityV2_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmCustomFieldV2" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "attachTo" "CrmCustomFieldAttachToV2" NOT NULL,
    "appliesTo" "CrmCustomFieldAttachToV2",
    "name" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" "CrmCustomFieldTypeV2" NOT NULL,
    "options" JSONB,
    "isMasked" BOOLEAN NOT NULL DEFAULT false,
    "isRequired" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmCustomFieldV2_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmCustomFieldValueV2" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "entityId" TEXT,
    "contactId" TEXT,
    "valueString" TEXT,
    "valueNumber" DOUBLE PRECISION,
    "valueBoolean" BOOLEAN,
    "value" TEXT,
    "valueJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmCustomFieldValueV2_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmSavedFilterV2" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "attachTo" "CrmCustomFieldAttachToV2" NOT NULL DEFAULT 'ENTITY',
    "filterJson" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmSavedFilterV2_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmFieldProtectionPolicyV2" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "attachTo" "CrmCustomFieldAttachToV2" NOT NULL,
    "fieldKey" TEXT NOT NULL,
    "isProtected" BOOLEAN NOT NULL DEFAULT true,
    "requirePassword" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrmFieldProtectionPolicyV2_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "CrmFieldRevealAuditV2" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "attachTo" "CrmCustomFieldAttachToV2" NOT NULL,
    "fieldKey" TEXT NOT NULL,
    "entityId" TEXT,
    "contactId" TEXT,
    "revealedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,

    CONSTRAINT "CrmFieldRevealAuditV2_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmEntityV2_clientId_status_updatedAt_idx" ON "CrmEntityV2"("clientId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmEntityV2_clientId_entityName_idx" ON "CrmEntityV2"("clientId", "entityName");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmEntityV2_clientId_parentEntityId_idx" ON "CrmEntityV2"("clientId", "parentEntityId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmEntityV2_abn_idx" ON "CrmEntityV2"("abn");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmEntityV2_acn_idx" ON "CrmEntityV2"("acn");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmContactV2_clientId_entityId_isPrimaryContact_idx" ON "CrmContactV2"("clientId", "entityId", "isPrimaryContact");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmContactV2_clientId_email_idx" ON "CrmContactV2"("clientId", "email");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmOwnershipV2_clientId_entityId_idx" ON "CrmOwnershipV2"("clientId", "entityId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmOwnershipV2_clientId_ownerType_ownerContactId_idx" ON "CrmOwnershipV2"("clientId", "ownerType", "ownerContactId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmOwnershipV2_clientId_ownerType_ownerEntityId_idx" ON "CrmOwnershipV2"("clientId", "ownerType", "ownerEntityId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmActivityV2_clientId_entityId_happenedAt_idx" ON "CrmActivityV2"("clientId", "entityId", "happenedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmActivityV2_clientId_entityId_type_idx" ON "CrmActivityV2"("clientId", "entityId", "type");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmActivityV2_clientId_contactId_idx" ON "CrmActivityV2"("clientId", "contactId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmCustomFieldV2_clientId_attachTo_isActive_idx" ON "CrmCustomFieldV2"("clientId", "attachTo", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CrmCustomFieldV2_clientId_attachTo_name_key" ON "CrmCustomFieldV2"("clientId", "attachTo", "name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmCustomFieldValueV2_clientId_fieldId_idx" ON "CrmCustomFieldValueV2"("clientId", "fieldId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmCustomFieldValueV2_clientId_entityId_idx" ON "CrmCustomFieldValueV2"("clientId", "entityId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmCustomFieldValueV2_clientId_contactId_idx" ON "CrmCustomFieldValueV2"("clientId", "contactId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmSavedFilterV2_clientId_attachTo_idx" ON "CrmSavedFilterV2"("clientId", "attachTo");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CrmSavedFilterV2_clientId_name_attachTo_key" ON "CrmSavedFilterV2"("clientId", "name", "attachTo");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmFieldProtectionPolicyV2_clientId_attachTo_idx" ON "CrmFieldProtectionPolicyV2"("clientId", "attachTo");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CrmFieldProtectionPolicyV2_clientId_attachTo_fieldKey_key" ON "CrmFieldProtectionPolicyV2"("clientId", "attachTo", "fieldKey");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmFieldRevealAuditV2_clientId_userId_revealedAt_idx" ON "CrmFieldRevealAuditV2"("clientId", "userId", "revealedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmFieldRevealAuditV2_clientId_attachTo_fieldKey_idx" ON "CrmFieldRevealAuditV2"("clientId", "attachTo", "fieldKey");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmEntityV2" ADD CONSTRAINT "CrmEntityV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmEntityV2" ADD CONSTRAINT "CrmEntityV2_parentEntityId_fkey" FOREIGN KEY ("parentEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmEntityV2" ADD CONSTRAINT "CrmEntityV2_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmContactV2" ADD CONSTRAINT "CrmContactV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmContactV2" ADD CONSTRAINT "CrmContactV2_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CrmEntityV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmContactV2" ADD CONSTRAINT "CrmContactV2_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmOwnershipV2" ADD CONSTRAINT "CrmOwnershipV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmOwnershipV2" ADD CONSTRAINT "CrmOwnershipV2_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CrmEntityV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmOwnershipV2" ADD CONSTRAINT "CrmOwnershipV2_ownerContactId_fkey" FOREIGN KEY ("ownerContactId") REFERENCES "CrmContactV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmOwnershipV2" ADD CONSTRAINT "CrmOwnershipV2_ownerEntityId_fkey" FOREIGN KEY ("ownerEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmActivityV2" ADD CONSTRAINT "CrmActivityV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmActivityV2" ADD CONSTRAINT "CrmActivityV2_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CrmEntityV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmActivityV2" ADD CONSTRAINT "CrmActivityV2_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "CrmContactV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmActivityV2" ADD CONSTRAINT "CrmActivityV2_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldV2" ADD CONSTRAINT "CrmCustomFieldV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldValueV2" ADD CONSTRAINT "CrmCustomFieldValueV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldValueV2" ADD CONSTRAINT "CrmCustomFieldValueV2_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "CrmCustomFieldV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldValueV2" ADD CONSTRAINT "CrmCustomFieldValueV2_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CrmEntityV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldValueV2" ADD CONSTRAINT "CrmCustomFieldValueV2_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "CrmContactV2"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmSavedFilterV2" ADD CONSTRAINT "CrmSavedFilterV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmFieldProtectionPolicyV2" ADD CONSTRAINT "CrmFieldProtectionPolicyV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmFieldRevealAuditV2" ADD CONSTRAINT "CrmFieldRevealAuditV2_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmFieldRevealAuditV2" ADD CONSTRAINT "CrmFieldRevealAuditV2_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

