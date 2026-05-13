-- CreateEnum
DO $$ BEGIN
CREATE TYPE "ESignDocumentStatus" AS ENUM ('DRAFT', 'SENT', 'IN_PROGRESS', 'COMPLETED', 'DECLINED', 'EXPIRED', 'VOIDED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "ESignFieldType" AS ENUM ('SIGNATURE', 'INITIALS', 'DATE', 'TEXT', 'CHECKBOX');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "ESignSignerStatus" AS ENUM ('PENDING', 'VIEWED', 'SIGNED', 'DECLINED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "ESignAuditAction" AS ENUM ('DOCUMENT_CREATED', 'DOCUMENT_SENT', 'DOCUMENT_VIEWED', 'FIELD_SIGNED', 'DOCUMENT_SIGNED', 'DOCUMENT_DECLINED', 'DOCUMENT_COMPLETED', 'DOCUMENT_EXPIRED', 'REMINDER_SENT', 'DOCUMENT_VOIDED', 'NEXT_SIGNER_INVITED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "ESignDocument" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT DEFAULT '',
    "status" "ESignDocumentStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "originalPdfBlobName" TEXT,
    "originalPdfSize" INTEGER,
    "signedPdfBlobName" TEXT,
    "signedPdfGeneratedAt" TIMESTAMP(3),
    "signingOrder" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3),
    "reminderDays" INTEGER NOT NULL DEFAULT 3,
    "lastReminderSent" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ESignDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ESignField" (
    "id" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" "ESignFieldType" NOT NULL DEFAULT 'SIGNATURE',
    "required" BOOLEAN NOT NULL DEFAULT true,
    "assignedTo" TEXT,
    "page" INTEGER NOT NULL DEFAULT 1,
    "x" DOUBLE PRECISION,
    "y" DOUBLE PRECISION,
    "width" DOUBLE PRECISION,
    "height" DOUBLE PRECISION,
    "documentId" TEXT NOT NULL,

    CONSTRAINT "ESignField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ESignSigner" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'signer',
    "order" INTEGER NOT NULL DEFAULT 1,
    "status" "ESignSignerStatus" NOT NULL DEFAULT 'PENDING',
    "token" TEXT NOT NULL,
    "tokenExpiry" TIMESTAMP(3),
    "signedAt" TIMESTAMP(3),
    "viewedAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "declineReason" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "documentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ESignSigner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ESignCompletedField" (
    "id" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" TEXT DEFAULT '',
    "signatureDataUrl" TEXT DEFAULT '',
    "page" INTEGER,
    "x" DOUBLE PRECISION,
    "y" DOUBLE PRECISION,
    "width" DOUBLE PRECISION,
    "height" DOUBLE PRECISION,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "signerId" TEXT NOT NULL,

    CONSTRAINT "ESignCompletedField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ESignAuditEvent" (
    "id" TEXT NOT NULL,
    "action" "ESignAuditAction" NOT NULL,
    "actor" TEXT,
    "actorIp" TEXT,
    "details" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "documentId" TEXT NOT NULL,

    CONSTRAINT "ESignAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ESignDocument_documentId_key" ON "ESignDocument"("documentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ESignDocument_createdById_status_idx" ON "ESignDocument"("createdById", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ESignDocument_clientId_idx" ON "ESignDocument"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ESignField_fieldId_key" ON "ESignField"("fieldId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ESignField_documentId_idx" ON "ESignField"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ESignSigner_token_key" ON "ESignSigner"("token");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ESignSigner_documentId_idx" ON "ESignSigner"("documentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ESignSigner_token_idx" ON "ESignSigner"("token");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ESignSigner_email_idx" ON "ESignSigner"("email");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ESignCompletedField_signerId_idx" ON "ESignCompletedField"("signerId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ESignAuditEvent_documentId_timestamp_idx" ON "ESignAuditEvent"("documentId", "timestamp");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ESignDocument" ADD CONSTRAINT "ESignDocument_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ESignDocument" ADD CONSTRAINT "ESignDocument_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ESignDocument" ADD CONSTRAINT "ESignDocument_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ESignField" ADD CONSTRAINT "ESignField_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ESignDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ESignSigner" ADD CONSTRAINT "ESignSigner_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ESignDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ESignCompletedField" ADD CONSTRAINT "ESignCompletedField_signerId_fkey" FOREIGN KEY ("signerId") REFERENCES "ESignSigner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "ESignAuditEvent" ADD CONSTRAINT "ESignAuditEvent_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "ESignDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
