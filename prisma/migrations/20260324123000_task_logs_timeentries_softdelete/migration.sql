-- AlterTable
ALTER TABLE "Task" ADD COLUMN "assignedBy" TEXT;
ALTER TABLE "Task" ADD COLUMN "clientApproval" BOOLEAN;
ALTER TABLE "Task" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN "deletedBy" TEXT;
ALTER TABLE "Task" ADD COLUMN "endDate" TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN "internalApproval" BOOLEAN;
ALTER TABLE "Task" ADD COLUMN "isBlocked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Task" ADD COLUMN "isDeleted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Task" ADD COLUMN "startDate" TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN "timerStartedBy" TEXT;

-- AlterTable
ALTER TABLE "Worksheet" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "Worksheet" ADD COLUMN "deletedBy" TEXT;
ALTER TABLE "Worksheet" ADD COLUMN "isDeleted" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE IF NOT EXISTS "TaskLog" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "performedBy" TEXT NOT NULL,
    "notes" TEXT,
    "changes" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "TaskTimeEntry" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3),
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "isManualEntry" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TaskTimeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskLog_taskId_createdAt_idx" ON "TaskLog"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskTimeEntry_taskId_startTime_idx" ON "TaskTimeEntry"("taskId", "startTime");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskTimeEntry_userId_startTime_idx" ON "TaskTimeEntry"("userId", "startTime");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "TaskLog" ADD CONSTRAINT "TaskLog_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "TaskTimeEntry" ADD CONSTRAINT "TaskTimeEntry_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
