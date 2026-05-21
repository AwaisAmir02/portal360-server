/*
  Warnings:

  - You are about to drop the column `verifimeWebhookSecret` on the `VerifimeConnection` table. All the data in the column will be lost.
  - Made the column `lastName` on table `CrmContactV2` required. This step will fail if there are existing NULL values in that column.
  - Made the column `email` on table `CrmContactV2` required. This step will fail if there are existing NULL values in that column.
  - Made the column `phone` on table `CrmContactV2` required. This step will fail if there are existing NULL values in that column.

*/
-- CreateEnum
CREATE TYPE "VerifimeOnboardingStatus" AS ENUM ('INIT', 'PROGRAM_READY', 'CONSENT_GIVEN', 'PAYMENT_DONE', 'CONNECTED');

-- CreateEnum
CREATE TYPE "VerifimeProgramType" AS ENUM ('EXISTING', 'NEW');

-- CreateEnum
CREATE TYPE "VerifimeAustracProgramStatus" AS ENUM ('DRAFT', 'COMPLETE', 'PENDING_SUBMISSION');

-- CreateEnum
CREATE TYPE "VerifimeConsentType" AS ENUM ('VERIFICATION_CHECKS', 'AML_CTF_TERMS');

-- CreateEnum
CREATE TYPE "VerifimeScheduleStatus" AS ENUM ('ACTIVE', 'PENDING_CONFIRMATION', 'OVERDUE', 'ONE_TIME_DONE', 'PAUSED');

-- CreateEnum
CREATE TYPE "VerifimeCheckOverallStatus" AS ENUM ('PASS', 'FAIL', 'PARTIAL', 'PROCESSING', 'EXPIRED');

-- CreateEnum
CREATE TYPE "VerifimeRiskRating" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "VerifimeTriggerSource" AS ENUM ('AUTO', 'MANUAL', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "VerifimeFrequency" AS ENUM ('ONE_TIME', 'YEARLY', 'EVERY_2_YEARS');

-- AlterTable
ALTER TABLE "CrmActivityV2" ADD COLUMN     "body" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "dueDate" TIMESTAMP(3),
ADD COLUMN     "meetingDate" TIMESTAMP(3),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "subject" TEXT;

-- AlterTable
ALTER TABLE "CrmContactV2" ADD COLUMN     "imageUrl" TEXT,
ALTER COLUMN "lastName" SET NOT NULL,
ALTER COLUMN "email" SET NOT NULL,
ALTER COLUMN "phone" SET NOT NULL;

-- AlterTable
ALTER TABLE "CrmCustomFieldV2" ADD COLUMN     "appliesTo" "CrmCustomFieldAttachToV2",
ADD COLUMN     "isMasked" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "CrmCustomFieldValueV2" ADD COLUMN     "value" TEXT;

-- AlterTable
ALTER TABLE "CrmEntityV2" ADD COLUMN     "asicLastRenewalDate" TIMESTAMP(3),
ADD COLUMN     "asicNextRenewalDate" TIMESTAMP(3),
ADD COLUMN     "financialYearType" TEXT DEFAULT 'Standard (1 Jul – 30 Jun)',
ADD COLUMN     "payrollEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "payrollNumber" TEXT,
ADD COLUMN     "payrollState" TEXT,
ADD COLUMN     "tenantId" TEXT,
ADD COLUMN     "workcoverEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "workcoverPolicyNumber" TEXT,
ADD COLUMN     "workcoverState" TEXT;

-- AlterTable
ALTER TABLE "CrmOwnershipV2" ADD COLUMN     "ownershipPercentage" DECIMAL(5,2),
ADD COLUMN     "shareClass" TEXT;

-- AlterTable
ALTER TABLE "CustomTaskStatus" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "billingFinalizedAt" TIMESTAMP(3),
ADD COLUMN     "billingMode" TEXT DEFAULT 'time',
ADD COLUMN     "billingRate" DECIMAL(10,2),
ADD COLUMN     "isBillingFinalized" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lodgementId" TEXT;

-- AlterTable
ALTER TABLE "TaskTemplate" ADD COLUMN     "billingMode" TEXT DEFAULT 'time',
ADD COLUMN     "billingRate" DECIMAL(10,2),
ADD COLUMN     "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM';

-- AlterTable
ALTER TABLE "VerifimeConnection" DROP COLUMN "verifimeWebhookSecret",
ADD COLUMN     "austracProgramId" TEXT,
ADD COLUMN     "onboardingPaymentIntentId" TEXT,
ADD COLUMN     "onboardingPaymentStatus" "VerifimeStripePaymentStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "onboardingStatus" "VerifimeOnboardingStatus" NOT NULL DEFAULT 'INIT',
ALTER COLUMN "isActive" SET DEFAULT false,
ALTER COLUMN "connectedAt" DROP NOT NULL,
ALTER COLUMN "connectedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "VerifimeOrder" ADD COLUMN     "clientRecordId" TEXT,
ADD COLUMN     "crmContactId" TEXT,
ADD COLUMN     "customerName" TEXT,
ADD COLUMN     "riskRating" "VerifimeRiskRating",
ADD COLUMN     "triggeredBy" "VerifimeTriggerSource" NOT NULL DEFAULT 'MANUAL';

-- CreateTable
CREATE TABLE "TaskTemplateAssignee" (
    "templateId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskTemplateAssignee_pkey" PRIMARY KEY ("templateId","userId")
);

-- CreateTable
CREATE TABLE "TaskTemplateSubtask" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "orderIndex" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskTemplateSubtask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerifimeAustracProgram" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "programType" "VerifimeProgramType" NOT NULL DEFAULT 'EXISTING',
    "status" "VerifimeAustracProgramStatus" NOT NULL DEFAULT 'DRAFT',
    "documentBlobName" TEXT,
    "documentName" TEXT,
    "documentMimeType" TEXT,
    "programData" JSONB,
    "riskFactors" JSONB,
    "mitigationFactors" JSONB,
    "customerTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "aiSummary" TEXT,
    "aiExtractedAt" TIMESTAMP(3),
    "currentStep" INTEGER NOT NULL DEFAULT 1,
    "completedSteps" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "submittedToAustrac" BOOLEAN NOT NULL DEFAULT false,
    "submittedToAustracAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimeAustracProgram_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerifimeConsentLog" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "consentType" "VerifimeConsentType" NOT NULL,
    "accepted" BOOLEAN NOT NULL,
    "version" TEXT NOT NULL DEFAULT '1.0',
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VerifimeConsentLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerifimeSettings" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verificationFrequency" "VerifimeFrequency" NOT NULL DEFAULT 'YEARLY',
    "autoRunChecks" BOOLEAN NOT NULL DEFAULT false,
    "defaultChecks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "favoriteChecks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimeSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerifimeRiskMapping" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "austracProgramId" TEXT NOT NULL,
    "mappings" JSONB NOT NULL DEFAULT '[]',
    "recommendedChecks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "otherChecks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimeRiskMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerifimeClientSchedule" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "crmEntityId" TEXT NOT NULL,
    "clientRecordId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "clientEmail" TEXT NOT NULL,
    "clientName" TEXT,
    "clientPhone" TEXT,
    "firstVerificationDate" TIMESTAMP(3),
    "lastVerificationDate" TIMESTAMP(3),
    "nextDueDate" TIMESTAMP(3),
    "status" "VerifimeScheduleStatus" NOT NULL DEFAULT 'ACTIVE',
    "pendingConfirmationSince" TIMESTAMP(3),
    "selectedChecks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "favoriteChecks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "verificationHistory" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimeClientSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VerifimeCheckResult" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "crmEntityId" TEXT NOT NULL,
    "scheduleId" TEXT,
    "runDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "triggeredBy" "VerifimeTriggerSource" NOT NULL DEFAULT 'MANUAL',
    "overallStatus" "VerifimeCheckOverallStatus" NOT NULL DEFAULT 'PROCESSING',
    "riskRating" "VerifimeRiskRating",
    "assessmentStatus" TEXT,
    "reportUrl" TEXT,
    "checkResults" JSONB NOT NULL DEFAULT '[]',
    "passedChecks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "failedChecks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rawResultData" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimeCheckResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuickbooksCompanyConnection" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT,
    "realmId" TEXT NOT NULL,
    "companyName" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "isIgnored" BOOLEAN NOT NULL DEFAULT false,
    "lastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuickbooksCompanyConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MyobCompanyConnection" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT,
    "companyFileId" TEXT NOT NULL,
    "companyFileName" TEXT,
    "companyFileUri" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "isIgnored" BOOLEAN NOT NULL DEFAULT false,
    "lastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MyobCompanyConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingItem" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "accountCode" TEXT,
    "taxType" TEXT DEFAULT 'OUTPUT',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskBillingItem" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "billingItemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "discount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "subtotal" DECIMAL(10,2) NOT NULL,
    "tax" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(10,2) NOT NULL,
    "description" TEXT,
    "accountCode" TEXT,
    "taxType" TEXT,
    "isBilled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskBillingItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TaskTemplateAssignee_userId_idx" ON "TaskTemplateAssignee"("userId");

-- CreateIndex
CREATE INDEX "TaskTemplateSubtask_templateId_idx" ON "TaskTemplateSubtask"("templateId");

-- CreateIndex
CREATE UNIQUE INDEX "VerifimeAustracProgram_clientId_key" ON "VerifimeAustracProgram"("clientId");

-- CreateIndex
CREATE INDEX "VerifimeAustracProgram_clientId_idx" ON "VerifimeAustracProgram"("clientId");

-- CreateIndex
CREATE INDEX "VerifimeConsentLog_clientId_consentType_idx" ON "VerifimeConsentLog"("clientId", "consentType");

-- CreateIndex
CREATE UNIQUE INDEX "VerifimeSettings_clientId_key" ON "VerifimeSettings"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "VerifimeRiskMapping_clientId_key" ON "VerifimeRiskMapping"("clientId");

-- CreateIndex
CREATE INDEX "VerifimeClientSchedule_nextDueDate_status_idx" ON "VerifimeClientSchedule"("nextDueDate", "status");

-- CreateIndex
CREATE INDEX "VerifimeClientSchedule_clientId_idx" ON "VerifimeClientSchedule"("clientId");

-- CreateIndex
CREATE INDEX "VerifimeClientSchedule_clientId_clientRecordId_idx" ON "VerifimeClientSchedule"("clientId", "clientRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "VerifimeClientSchedule_clientId_crmEntityId_key" ON "VerifimeClientSchedule"("clientId", "crmEntityId");

-- CreateIndex
CREATE UNIQUE INDEX "VerifimeCheckResult_orderId_key" ON "VerifimeCheckResult"("orderId");

-- CreateIndex
CREATE INDEX "VerifimeCheckResult_clientId_crmEntityId_createdAt_idx" ON "VerifimeCheckResult"("clientId", "crmEntityId", "createdAt");

-- CreateIndex
CREATE INDEX "QuickbooksCompanyConnection_clientId_isActive_idx" ON "QuickbooksCompanyConnection"("clientId", "isActive");

-- CreateIndex
CREATE INDEX "QuickbooksCompanyConnection_clientId_isIgnored_idx" ON "QuickbooksCompanyConnection"("clientId", "isIgnored");

-- CreateIndex
CREATE UNIQUE INDEX "QuickbooksCompanyConnection_clientId_realmId_key" ON "QuickbooksCompanyConnection"("clientId", "realmId");

-- CreateIndex
CREATE INDEX "MyobCompanyConnection_clientId_isActive_idx" ON "MyobCompanyConnection"("clientId", "isActive");

-- CreateIndex
CREATE INDEX "MyobCompanyConnection_clientId_isIgnored_idx" ON "MyobCompanyConnection"("clientId", "isIgnored");

-- CreateIndex
CREATE UNIQUE INDEX "MyobCompanyConnection_clientId_companyFileId_key" ON "MyobCompanyConnection"("clientId", "companyFileId");

-- CreateIndex
CREATE INDEX "BillingItem_clientId_idx" ON "BillingItem"("clientId");

-- CreateIndex
CREATE INDEX "BillingItem_clientId_isActive_idx" ON "BillingItem"("clientId", "isActive");

-- CreateIndex
CREATE INDEX "TaskBillingItem_taskId_idx" ON "TaskBillingItem"("taskId");

-- CreateIndex
CREATE INDEX "TaskBillingItem_billingItemId_idx" ON "TaskBillingItem"("billingItemId");

-- CreateIndex
CREATE INDEX "Task_billingMode_idx" ON "Task"("billingMode");

-- CreateIndex
CREATE INDEX "VerifimeOrder_clientId_crmContactId_idx" ON "VerifimeOrder"("clientId", "crmContactId");

-- CreateIndex
CREATE INDEX "VerifimeOrder_clientId_clientRecordId_idx" ON "VerifimeOrder"("clientId", "clientRecordId");

-- AddForeignKey
ALTER TABLE "TaskTemplateAssignee" ADD CONSTRAINT "TaskTemplateAssignee_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "TaskTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTemplateAssignee" ADD CONSTRAINT "TaskTemplateAssignee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTemplateSubtask" ADD CONSTRAINT "TaskTemplateSubtask_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "TaskTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeConnection" ADD CONSTRAINT "VerifimeConnection_austracProgramId_fkey" FOREIGN KEY ("austracProgramId") REFERENCES "VerifimeAustracProgram"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeAustracProgram" ADD CONSTRAINT "VerifimeAustracProgram_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeAustracProgram" ADD CONSTRAINT "VerifimeAustracProgram_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeConsentLog" ADD CONSTRAINT "VerifimeConsentLog_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeConsentLog" ADD CONSTRAINT "VerifimeConsentLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeSettings" ADD CONSTRAINT "VerifimeSettings_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeSettings" ADD CONSTRAINT "VerifimeSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeRiskMapping" ADD CONSTRAINT "VerifimeRiskMapping_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeClientSchedule" ADD CONSTRAINT "VerifimeClientSchedule_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeClientSchedule" ADD CONSTRAINT "VerifimeClientSchedule_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeCheckResult" ADD CONSTRAINT "VerifimeCheckResult_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VerifimeCheckResult" ADD CONSTRAINT "VerifimeCheckResult_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "VerifimeClientSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuickbooksCompanyConnection" ADD CONSTRAINT "QuickbooksCompanyConnection_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MyobCompanyConnection" ADD CONSTRAINT "MyobCompanyConnection_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EngagementService" ADD CONSTRAINT "EngagementService_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "ServicePackage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingItem" ADD CONSTRAINT "BillingItem_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskBillingItem" ADD CONSTRAINT "TaskBillingItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskBillingItem" ADD CONSTRAINT "TaskBillingItem_billingItemId_fkey" FOREIGN KEY ("billingItemId") REFERENCES "BillingItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "IntegrationEntityMapping_clientId_provider_externalEntityType_e" RENAME TO "IntegrationEntityMapping_clientId_provider_externalEntityTy_key";

-- RenameIndex
ALTER INDEX "IntegrationEntityMapping_clientId_provider_externalEntityType_i" RENAME TO "IntegrationEntityMapping_clientId_provider_externalEntityTy_idx";

-- RenameIndex
ALTER INDEX "IntegrationEntityMapping_clientId_provider_portalEntityType_por" RENAME TO "IntegrationEntityMapping_clientId_provider_portalEntityType_key";
