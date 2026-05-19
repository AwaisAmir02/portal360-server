-- CreateTable CustomTaskStatus
CREATE TABLE IF NOT EXISTS "CustomTaskStatus" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#6366F1',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "awaitingClientApproval" BOOLEAN NOT NULL DEFAULT false,
    "awaitingInternalApproval" BOOLEAN NOT NULL DEFAULT false,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomTaskStatus_pkey" PRIMARY KEY ("id")
);

-- Add customStatusId to Task
DO $$ BEGIN
  ALTER TABLE "Task" ADD COLUMN "customStatusId" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

-- CreateUnique
DO $$ BEGIN
  ALTER TABLE "CustomTaskStatus" ADD CONSTRAINT "CustomTaskStatus_clientId_name_key" UNIQUE ("clientId", "name");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CustomTaskStatus_clientId_idx" ON "CustomTaskStatus"("clientId");
CREATE INDEX IF NOT EXISTS "Task_customStatusId_idx" ON "Task"("customStatusId");

-- AddForeignKey CustomTaskStatus -> Client
DO $$ BEGIN
  ALTER TABLE "CustomTaskStatus" ADD CONSTRAINT "CustomTaskStatus_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey Task -> CustomTaskStatus
DO $$ BEGIN
  ALTER TABLE "Task" ADD CONSTRAINT "Task_customStatusId_fkey"
    FOREIGN KEY ("customStatusId") REFERENCES "CustomTaskStatus"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
