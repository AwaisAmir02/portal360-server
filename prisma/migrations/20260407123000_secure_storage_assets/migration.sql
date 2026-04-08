-- CreateEnum
CREATE TYPE "StoredAssetResourceType" AS ENUM (
    'GENERIC',
    'USER_PERSONAL_FILE',
    'COMMUNICATION_FILE',
    'TASK_ATTACHMENT',
    'USER_PROFILE_IMAGE',
    'CLIENT_LOGO',
    'TEAM_MEMBER_PROFILE_IMAGE'
);

-- CreateTable
CREATE TABLE "StoredAsset" (
    "id" TEXT NOT NULL,
    "clientId" TEXT,
    "ownerUserId" TEXT,
    "resourceType" "StoredAssetResourceType" NOT NULL DEFAULT 'GENERIC',
    "resourceId" TEXT,
    "blobPath" TEXT NOT NULL,
    "downloadToken" TEXT NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoredAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoredAsset_downloadToken_key" ON "StoredAsset"("downloadToken");

-- CreateIndex
CREATE INDEX "StoredAsset_clientId_resourceType_idx" ON "StoredAsset"("clientId", "resourceType");

-- CreateIndex
CREATE INDEX "StoredAsset_ownerUserId_idx" ON "StoredAsset"("ownerUserId");

-- CreateIndex
CREATE INDEX "StoredAsset_resourceType_resourceId_idx" ON "StoredAsset"("resourceType", "resourceId");

-- CreateIndex
CREATE INDEX "StoredAsset_blobPath_idx" ON "StoredAsset"("blobPath");

-- AddForeignKey
ALTER TABLE "StoredAsset" ADD CONSTRAINT "StoredAsset_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredAsset" ADD CONSTRAINT "StoredAsset_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
