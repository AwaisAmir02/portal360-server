-- CreateEnum
DO $$ BEGIN
CREATE TYPE "EmailRuleConditionField" AS ENUM ('FROM', 'TO', 'CC', 'BCC', 'SUBJECT', 'BODY', 'FROM_DOMAIN', 'RECIPIENT_COUNT', 'HAS_ATTACHMENTS', 'SENDER_IN_CONTACTS');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "EmailRuleConditionOperator" AS ENUM ('EQUALS', 'CONTAINS', 'NOT_CONTAINS', 'STARTS_WITH', 'ENDS_WITH', 'MATCHES_REGEX', 'GREATER_THAN', 'LESS_THAN');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "EmailRuleActionType" AS ENUM ('TAG', 'MOVE_TO_FOLDER', 'MARK_AS_READ', 'MARK_AS_UNREAD', 'STAR', 'FLAG', 'ASSIGN_TO_USER', 'DELETE', 'SKIP_INBOX', 'AUTO_REPLY', 'FORWARD_TO', 'CREATE_TASK', 'LINK_TO_CRM', 'APPLY_LABEL');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "EmailRuleExecutionStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'SKIPPED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "VerifimeStripePaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "VerifimeOrderStatus" AS ENUM ('PENDING_INVITE', 'INVITE_SENT', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "VerifimeWebhookStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "VerifimePricingCategory" AS ENUM ('INDIVIDUAL', 'ORGANISATION', 'ADDITIONAL');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "ReminderStatus" AS ENUM ('pending', 'triggered');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AlterTable (guarded for drifted DBs / shadow DBs)
DO $$
BEGIN
  IF to_regclass('public."BillingItem"') IS NOT NULL THEN
    ALTER TABLE "BillingItem"
      ALTER COLUMN "unitPrice" DROP DEFAULT,
      ALTER COLUMN "updatedAt" DROP DEFAULT;
  END IF;
END
$$;

-- AlterTable
ALTER TABLE "EmailRule" ADD COLUMN     "description" TEXT,
ADD COLUMN     "stopIfMatch" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable (guarded)
DO $$
BEGIN
  IF to_regclass('public."TaskBillingItem"') IS NOT NULL THEN
    ALTER TABLE "TaskBillingItem" ALTER COLUMN "updatedAt" DROP DEFAULT;
  END IF;
END
$$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "Reminder" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "reminderDatetime" TIMESTAMP(3) NOT NULL,
    "status" "ReminderStatus" NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Reminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "Meeting" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "meetingTitle" TEXT NOT NULL,
    "dateTime" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Meeting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailRuleExecutionLog" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "messageId" TEXT,
    "isDryRun" BOOLEAN NOT NULL DEFAULT false,
    "status" "EmailRuleExecutionStatus" NOT NULL DEFAULT 'PENDING',
    "conditionsMatched" BOOLEAN NOT NULL DEFAULT false,
    "actionsExecuted" JSONB,
    "errorMessage" TEXT,
    "emailContext" JSONB,
    "executedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailRuleExecutionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "VerifimeConnection" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "connectedByUserId" TEXT NOT NULL,
    "verifimeOrgCode" TEXT,
    "verifimeWebhookSecret" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "totalOrders" INTEGER NOT NULL DEFAULT 0,
    "totalSpent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimeConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "VerifimePricing" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "price" DOUBLE PRECISION,
    "isPOA" BOOLEAN NOT NULL DEFAULT false,
    "category" "VerifimePricingCategory" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimePricing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "VerifimeOrder" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "crmEntityId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "endClientEmail" TEXT NOT NULL,
    "endClientName" TEXT,
    "endClientPhone" TEXT,
    "verificationItems" JSONB NOT NULL DEFAULT '[]',
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "stripePaymentIntentId" TEXT,
    "stripePaymentStatus" "VerifimeStripePaymentStatus" NOT NULL DEFAULT 'PENDING',
    "verifimeReferenceId" TEXT,
    "verifimeInviteId" TEXT,
    "verifimeStatus" "VerifimeOrderStatus" NOT NULL DEFAULT 'PENDING_INVITE',
    "assessmentStatus" TEXT,
    "verifimeResultData" JSONB,
    "verificationReportUrl" TEXT,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "lastRetryAt" TIMESTAMP(3),
    "inviteSentAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "expiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimeOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "VerifimeSuggestion" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "crmEntityId" TEXT NOT NULL,
    "createdByUserId" TEXT,
    "documentName" TEXT,
    "suggestedVerifications" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "selectedVerifications" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "totalAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "aiSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimeSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "VerifimeWebhookEvent" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "referenceData" TEXT NOT NULL,
    "status" "VerifimeWebhookStatus" NOT NULL DEFAULT 'PENDING',
    "payload" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerifimeWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "XeroCompanyConnection" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT,
    "tenantId" TEXT NOT NULL,
    "tenantName" TEXT,
    "tenantType" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "isIgnored" BOOLEAN NOT NULL DEFAULT false,
    "lastSyncAt" TIMESTAMP(3),
    "syncErrors" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "XeroCompanyConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "XeroLog" (
    "id" TEXT NOT NULL,
    "clientId" TEXT,
    "userId" TEXT,
    "connectionId" TEXT,
    "xeroEmail" TEXT,
    "tenantId" TEXT,
    "tenantName" TEXT,
    "event" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'info',
    "resource" TEXT,
    "errorSource" TEXT,
    "syncStats" JSONB,
    "errorDetails" JSONB,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "XeroLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ServiceCatalogueItem" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "description" TEXT,
    "amlDesignatedService" BOOLEAN NOT NULL DEFAULT false,
    "defaultFee" DOUBLE PRECISION,
    "xeroMappingCode" TEXT,
    "myobMappingCode" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceCatalogueItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ServicePackage" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "basePrice" DOUBLE PRECISION,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServicePackage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ServicePackageLine" (
    "id" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "catalogueItemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "isOptional" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServicePackageLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EngagementService" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "crmLeadId" TEXT,
    "entityId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "totalAgreedFee" DOUBLE PRECISION,
    "engagementDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EngagementService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EngagementServiceLine" (
    "id" TEXT NOT NULL,
    "engagementId" TEXT NOT NULL,
    "catalogueItemId" TEXT,
    "customServiceName" TEXT,
    "agreedFee" DOUBLE PRECISION,
    "billingContactId" TEXT,
    "linkedEntityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EngagementServiceLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reminder_clientId_idx" ON "Reminder"("clientId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reminder_userId_idx" ON "Reminder"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reminder_messageId_idx" ON "Reminder"("messageId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Reminder_status_reminderDatetime_idx" ON "Reminder"("status", "reminderDatetime");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Meeting_clientId_idx" ON "Meeting"("clientId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Meeting_dateTime_idx" ON "Meeting"("dateTime");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailRuleExecutionLog_clientId_ruleId_executedAt_idx" ON "EmailRuleExecutionLog"("clientId", "ruleId", "executedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailRuleExecutionLog_clientId_messageId_idx" ON "EmailRuleExecutionLog"("clientId", "messageId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailRuleExecutionLog_clientId_status_idx" ON "EmailRuleExecutionLog"("clientId", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "VerifimeConnection_clientId_key" ON "VerifimeConnection"("clientId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "VerifimeConnection_connectedByUserId_idx" ON "VerifimeConnection"("connectedByUserId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "VerifimePricing_type_key" ON "VerifimePricing"("type");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "VerifimeOrder_verifimeReferenceId_key" ON "VerifimeOrder"("verifimeReferenceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "VerifimeOrder_clientId_verifimeStatus_idx" ON "VerifimeOrder"("clientId", "verifimeStatus");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "VerifimeOrder_clientId_crmEntityId_idx" ON "VerifimeOrder"("clientId", "crmEntityId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "VerifimeOrder_verifimeReferenceId_idx" ON "VerifimeOrder"("verifimeReferenceId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "VerifimeOrder_createdByUserId_idx" ON "VerifimeOrder"("createdByUserId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "VerifimeSuggestion_clientId_crmEntityId_idx" ON "VerifimeSuggestion"("clientId", "crmEntityId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "VerifimeSuggestion_createdByUserId_idx" ON "VerifimeSuggestion"("createdByUserId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "VerifimeWebhookEvent_eventId_key" ON "VerifimeWebhookEvent"("eventId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "VerifimeWebhookEvent_referenceData_idx" ON "VerifimeWebhookEvent"("referenceData");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "XeroCompanyConnection_clientId_isActive_idx" ON "XeroCompanyConnection"("clientId", "isActive");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "XeroCompanyConnection_clientId_isIgnored_idx" ON "XeroCompanyConnection"("clientId", "isIgnored");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "XeroCompanyConnection_clientId_tenantId_key" ON "XeroCompanyConnection"("clientId", "tenantId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "XeroLog_clientId_event_idx" ON "XeroLog"("clientId", "event");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "XeroLog_clientId_tenantId_idx" ON "XeroLog"("clientId", "tenantId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "XeroLog_clientId_status_idx" ON "XeroLog"("clientId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "XeroLog_event_status_idx" ON "XeroLog"("event", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "XeroLog_tenantId_idx" ON "XeroLog"("tenantId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ServiceCatalogueItem_clientId_idx" ON "ServiceCatalogueItem"("clientId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ServicePackage_clientId_idx" ON "ServicePackage"("clientId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ServicePackageLine_packageId_idx" ON "ServicePackageLine"("packageId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ServicePackageLine_catalogueItemId_idx" ON "ServicePackageLine"("catalogueItemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EngagementService_clientId_idx" ON "EngagementService"("clientId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EngagementService_crmLeadId_idx" ON "EngagementService"("crmLeadId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EngagementService_entityId_idx" ON "EngagementService"("entityId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EngagementServiceLine_engagementId_idx" ON "EngagementServiceLine"("engagementId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EngagementServiceLine_catalogueItemId_idx" ON "EngagementServiceLine"("catalogueItemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailRule_clientId_createdAt_idx" ON "EmailRule"("clientId", "createdAt");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "CrmCustomFieldValue" ADD CONSTRAINT "CrmCustomFieldValue_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "CrmContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "TenantChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailRuleExecutionLog" ADD CONSTRAINT "EmailRuleExecutionLog_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailRuleExecutionLog" ADD CONSTRAINT "EmailRuleExecutionLog_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "EmailRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "VerifimeConnection" ADD CONSTRAINT "VerifimeConnection_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "VerifimeConnection" ADD CONSTRAINT "VerifimeConnection_connectedByUserId_fkey" FOREIGN KEY ("connectedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "VerifimeOrder" ADD CONSTRAINT "VerifimeOrder_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "VerifimeOrder" ADD CONSTRAINT "VerifimeOrder_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "VerifimeSuggestion" ADD CONSTRAINT "VerifimeSuggestion_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "VerifimeSuggestion" ADD CONSTRAINT "VerifimeSuggestion_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "XeroCompanyConnection" ADD CONSTRAINT "XeroCompanyConnection_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ServiceCatalogueItem" ADD CONSTRAINT "ServiceCatalogueItem_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ServicePackage" ADD CONSTRAINT "ServicePackage_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ServicePackageLine" ADD CONSTRAINT "ServicePackageLine_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "ServicePackage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ServicePackageLine" ADD CONSTRAINT "ServicePackageLine_catalogueItemId_fkey" FOREIGN KEY ("catalogueItemId") REFERENCES "ServiceCatalogueItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EngagementService" ADD CONSTRAINT "EngagementService_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EngagementService" ADD CONSTRAINT "EngagementService_crmLeadId_fkey" FOREIGN KEY ("crmLeadId") REFERENCES "CrmLead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EngagementService" ADD CONSTRAINT "EngagementService_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EngagementServiceLine" ADD CONSTRAINT "EngagementServiceLine_engagementId_fkey" FOREIGN KEY ("engagementId") REFERENCES "EngagementService"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EngagementServiceLine" ADD CONSTRAINT "EngagementServiceLine_catalogueItemId_fkey" FOREIGN KEY ("catalogueItemId") REFERENCES "ServiceCatalogueItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
