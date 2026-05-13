-- CreateEnum
DO $$ BEGIN
CREATE TYPE "EmailAccountProvider" AS ENUM ('GMAIL', 'OUTLOOK', 'IMAP');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "EmailAccountStatus" AS ENUM ('ACTIVE', 'ERROR', 'DISCONNECTED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "EmailFolder" AS ENUM ('INBOX', 'SENT', 'DRAFT', 'TRASH', 'SPAM', 'ARCHIVE');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "SharedMailboxRole" AS ENUM ('OWNER', 'AGENT', 'VIEWER');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "EmailMessageStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailAccount" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "EmailAccountProvider" NOT NULL,
    "emailAddress" TEXT NOT NULL,
    "displayName" TEXT,
    "status" "EmailAccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "accessTokenEnc" TEXT NOT NULL,
    "refreshTokenEnc" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "syncMetadata" JSONB,
    "lastSyncAt" TIMESTAMP(3),
    "lastSyncError" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isShared" BOOLEAN NOT NULL DEFAULT false,
    "sharedMailboxId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailMessage" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "threadId" TEXT,
    "externalId" TEXT NOT NULL,
    "externalThreadId" TEXT,
    "subject" TEXT NOT NULL,
    "snippet" TEXT,
    "fromName" TEXT,
    "fromAddress" TEXT NOT NULL,
    "toAddresses" JSONB NOT NULL DEFAULT '[]',
    "ccAddresses" JSONB NOT NULL DEFAULT '[]',
    "bccAddresses" JSONB NOT NULL DEFAULT '[]',
    "bodyHtml" TEXT,
    "bodyText" TEXT,
    "folder" "EmailFolder" NOT NULL DEFAULT 'INBOX',
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "isStarred" BOOLEAN NOT NULL DEFAULT false,
    "isPinned" BOOLEAN NOT NULL DEFAULT false,
    "isFlagged" BOOLEAN NOT NULL DEFAULT false,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "status" "EmailMessageStatus" NOT NULL DEFAULT 'OPEN',
    "assignedToId" TEXT,
    "internalNote" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "hasAttachments" BOOLEAN NOT NULL DEFAULT false,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "providerLabels" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "crmEntityId" TEXT,

    CONSTRAINT "EmailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailThread" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "externalId" TEXT,
    "subject" TEXT NOT NULL,
    "snippet" TEXT,
    "participantAddresses" JSONB NOT NULL DEFAULT '[]',
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "lastMessageAt" TIMESTAMP(3) NOT NULL,
    "hasUnread" BOOLEAN NOT NULL DEFAULT false,
    "isStarred" BOOLEAN NOT NULL DEFAULT false,
    "folder" "EmailFolder" NOT NULL DEFAULT 'INBOX',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailTag" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#8b5cf6',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailMessageTag" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailMessageTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SharedMailbox" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "emailAddress" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SharedMailbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "SharedMailboxMember" (
    "id" TEXT NOT NULL,
    "mailboxId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "SharedMailboxRole" NOT NULL DEFAULT 'AGENT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SharedMailboxMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailDraft" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "subject" TEXT,
    "toAddresses" JSONB NOT NULL DEFAULT '[]',
    "ccAddresses" JSONB NOT NULL DEFAULT '[]',
    "bccAddresses" JSONB NOT NULL DEFAULT '[]',
    "bodyHtml" TEXT,
    "bodyText" TEXT,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "replyToId" TEXT,
    "scheduledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailSignature" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "bodyHtml" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailSignature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailTemplate" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "bodyHtml" TEXT NOT NULL,
    "isShared" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailRule" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "conditions" JSONB NOT NULL,
    "actions" JSONB NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmailRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailAccount_clientId_userId_status_idx" ON "EmailAccount"("clientId", "userId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailAccount_clientId_sharedMailboxId_idx" ON "EmailAccount"("clientId", "sharedMailboxId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailAccount_provider_status_idx" ON "EmailAccount"("provider", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "EmailAccount_clientId_userId_emailAddress_key" ON "EmailAccount"("clientId", "userId", "emailAddress");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailMessage_clientId_accountId_folder_receivedAt_idx" ON "EmailMessage"("clientId", "accountId", "folder", "receivedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailMessage_clientId_threadId_idx" ON "EmailMessage"("clientId", "threadId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailMessage_clientId_isRead_folder_idx" ON "EmailMessage"("clientId", "isRead", "folder");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailMessage_clientId_fromAddress_idx" ON "EmailMessage"("clientId", "fromAddress");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailMessage_clientId_assignedToId_idx" ON "EmailMessage"("clientId", "assignedToId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailMessage_externalId_idx" ON "EmailMessage"("externalId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailMessage_clientId_status_idx" ON "EmailMessage"("clientId", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "EmailMessage_accountId_externalId_key" ON "EmailMessage"("accountId", "externalId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailThread_clientId_folder_lastMessageAt_idx" ON "EmailThread"("clientId", "folder", "lastMessageAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailThread_clientId_hasUnread_idx" ON "EmailThread"("clientId", "hasUnread");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailThread_externalId_idx" ON "EmailThread"("externalId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailTag_clientId_idx" ON "EmailTag"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "EmailTag_clientId_name_key" ON "EmailTag"("clientId", "name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailMessageTag_tagId_idx" ON "EmailMessageTag"("tagId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "EmailMessageTag_messageId_tagId_key" ON "EmailMessageTag"("messageId", "tagId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SharedMailbox_clientId_isActive_idx" ON "SharedMailbox"("clientId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SharedMailbox_clientId_emailAddress_key" ON "SharedMailbox"("clientId", "emailAddress");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SharedMailboxMember_userId_idx" ON "SharedMailboxMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SharedMailboxMember_mailboxId_userId_key" ON "SharedMailboxMember"("mailboxId", "userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailDraft_clientId_userId_idx" ON "EmailDraft"("clientId", "userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailDraft_clientId_accountId_idx" ON "EmailDraft"("clientId", "accountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailSignature_accountId_idx" ON "EmailSignature"("accountId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailSignature_userId_idx" ON "EmailSignature"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailTemplate_clientId_isShared_idx" ON "EmailTemplate"("clientId", "isShared");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "EmailTemplate_clientId_name_key" ON "EmailTemplate"("clientId", "name");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EmailRule_clientId_isActive_priority_idx" ON "EmailRule"("clientId", "isActive", "priority");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailAccount" ADD CONSTRAINT "EmailAccount_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailAccount" ADD CONSTRAINT "EmailAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailAccount" ADD CONSTRAINT "EmailAccount_sharedMailboxId_fkey" FOREIGN KEY ("sharedMailboxId") REFERENCES "SharedMailbox"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "EmailAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "EmailThread"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_crmEntityId_fkey" FOREIGN KEY ("crmEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailThread" ADD CONSTRAINT "EmailThread_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailTag" ADD CONSTRAINT "EmailTag_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailMessageTag" ADD CONSTRAINT "EmailMessageTag_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "EmailMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailMessageTag" ADD CONSTRAINT "EmailMessageTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "EmailTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "SharedMailbox" ADD CONSTRAINT "SharedMailbox_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "SharedMailbox" ADD CONSTRAINT "SharedMailbox_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "SharedMailboxMember" ADD CONSTRAINT "SharedMailboxMember_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "SharedMailbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "SharedMailboxMember" ADD CONSTRAINT "SharedMailboxMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailDraft" ADD CONSTRAINT "EmailDraft_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailDraft" ADD CONSTRAINT "EmailDraft_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "EmailAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailDraft" ADD CONSTRAINT "EmailDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailSignature" ADD CONSTRAINT "EmailSignature_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "EmailAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailSignature" ADD CONSTRAINT "EmailSignature_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailTemplate" ADD CONSTRAINT "EmailTemplate_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailTemplate" ADD CONSTRAINT "EmailTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailRule" ADD CONSTRAINT "EmailRule_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "EmailRule" ADD CONSTRAINT "EmailRule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- RenameIndex
ALTER INDEX IF EXISTS "SyncedExternalRecord_clientId_provider_resourceType_updatedAt_i" RENAME TO "SyncedExternalRecord_clientId_provider_resourceType_updated_idx";
