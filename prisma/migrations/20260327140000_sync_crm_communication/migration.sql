-- AlterTable CrmLead
ALTER TABLE "CrmLead" ADD COLUMN "firstName" TEXT;
ALTER TABLE "CrmLead" ADD COLUMN "lastName" TEXT;
ALTER TABLE "CrmLead" ADD COLUMN "email" TEXT;
ALTER TABLE "CrmLead" ADD COLUMN "phone" TEXT;
ALTER TABLE "CrmLead" ADD COLUMN "companyName" TEXT;
ALTER TABLE "CrmLead" ADD COLUMN "source" TEXT;
ALTER TABLE "CrmLead" ADD COLUMN "notes" TEXT;
ALTER TABLE "CrmLead" ADD COLUMN "assignedToUserId" TEXT;
ALTER TABLE "CrmLead" ADD COLUMN "industry" TEXT;
ALTER TABLE "CrmLead" ADD COLUMN "leadScore" INTEGER;
ALTER TABLE "CrmLead" ADD COLUMN "tags" JSONB;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CrmLead_email_idx" ON "CrmLead"("email");

-- CreateTable
CREATE TABLE IF NOT EXISTS "SyncedExternalRecord" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "provider" "IntegrationProvider" NOT NULL,
    "resourceType" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SyncedExternalRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "SyncedExternalRecord_clientId_provider_resourceType_externalId_key" ON "SyncedExternalRecord"("clientId", "provider", "resourceType", "externalId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SyncedExternalRecord_clientId_provider_resourceType_idx" ON "SyncedExternalRecord"("clientId", "provider", "resourceType");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "SyncedExternalRecord" ADD CONSTRAINT "SyncedExternalRecord_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable CommunicationFolder
CREATE TABLE IF NOT EXISTS "CommunicationFolder" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdById" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommunicationFolder_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CommunicationFolder_clientId_idx" ON "CommunicationFolder"("clientId");

DO $$ BEGIN
ALTER TABLE "CommunicationFolder" ADD CONSTRAINT "CommunicationFolder_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
ALTER TABLE "CommunicationFolder" ADD CONSTRAINT "CommunicationFolder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable CommunicationFolderMember
CREATE TABLE IF NOT EXISTS "CommunicationFolderMember" (
    "id" TEXT NOT NULL,
    "folderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'viewer',

    CONSTRAINT "CommunicationFolderMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CommunicationFolderMember_folderId_userId_key" ON "CommunicationFolderMember"("folderId", "userId");
CREATE INDEX IF NOT EXISTS "CommunicationFolderMember_userId_idx" ON "CommunicationFolderMember"("userId");

DO $$ BEGIN
ALTER TABLE "CommunicationFolderMember" ADD CONSTRAINT "CommunicationFolderMember_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "CommunicationFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
ALTER TABLE "CommunicationFolderMember" ADD CONSTRAINT "CommunicationFolderMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable CommunicationFile
CREATE TABLE IF NOT EXISTS "CommunicationFile" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "folderId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommunicationFile_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CommunicationFile_clientId_folderId_idx" ON "CommunicationFile"("clientId", "folderId");
CREATE INDEX IF NOT EXISTS "CommunicationFile_folderId_idx" ON "CommunicationFile"("folderId");

DO $$ BEGIN
ALTER TABLE "CommunicationFile" ADD CONSTRAINT "CommunicationFile_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
ALTER TABLE "CommunicationFile" ADD CONSTRAINT "CommunicationFile_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "CommunicationFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
DO $$ BEGIN
ALTER TABLE "CommunicationFile" ADD CONSTRAINT "CommunicationFile_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
