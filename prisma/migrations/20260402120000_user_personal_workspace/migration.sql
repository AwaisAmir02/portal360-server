-- CreateTable
CREATE TABLE IF NOT EXISTS "UserPersonalFolder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "parentId" TEXT,
    "name" TEXT NOT NULL,
    "colorKey" TEXT NOT NULL DEFAULT 'slate',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isFavorite" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPersonalFolder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "UserPersonalFile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "folderId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPersonalFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "UserPersonalFolder_userId_idx" ON "UserPersonalFolder"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "UserPersonalFolder_userId_parentId_idx" ON "UserPersonalFolder"("userId", "parentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "UserPersonalFile_userId_folderId_idx" ON "UserPersonalFile"("userId", "folderId");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "UserPersonalFolder" ADD CONSTRAINT "UserPersonalFolder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "UserPersonalFolder" ADD CONSTRAINT "UserPersonalFolder_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "UserPersonalFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "UserPersonalFile" ADD CONSTRAINT "UserPersonalFile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "UserPersonalFile" ADD CONSTRAINT "UserPersonalFile_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "UserPersonalFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
