-- CreateEnum
DO $$ BEGIN
CREATE TYPE "WorkflowAutomationStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "WorkflowTriggerType" AS ENUM ('MANUAL', 'TASK_CREATED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateEnum
DO $$ BEGIN
CREATE TYPE "WorkflowRunStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "WorkflowAutomation" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "WorkflowAutomationStatus" NOT NULL DEFAULT 'DRAFT',
    "triggerType" "WorkflowTriggerType" NOT NULL DEFAULT 'MANUAL',
    "triggerConfig" JSONB,
    "sourcePrompt" TEXT,
    "nodes" JSONB NOT NULL,
    "edges" JSONB,
    "lastRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowAutomation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "WorkflowAutomationRun" (
    "id" TEXT NOT NULL,
    "workflowId" TEXT,
    "clientId" TEXT NOT NULL,
    "startedById" TEXT NOT NULL,
    "status" "WorkflowRunStatus" NOT NULL DEFAULT 'PENDING',
    "triggerType" "WorkflowTriggerType" NOT NULL,
    "eventKey" TEXT,
    "sourcePrompt" TEXT,
    "input" JSONB,
    "output" JSONB,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "WorkflowAutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkflowAutomation_clientId_status_triggerType_updatedAt_idx" ON "WorkflowAutomation"("clientId", "status", "triggerType", "updatedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkflowAutomation_clientId_createdById_updatedAt_idx" ON "WorkflowAutomation"("clientId", "createdById", "updatedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkflowAutomationRun_clientId_triggerType_startedAt_idx" ON "WorkflowAutomationRun"("clientId", "triggerType", "startedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkflowAutomationRun_workflowId_startedAt_idx" ON "WorkflowAutomationRun"("workflowId", "startedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "WorkflowAutomationRun_startedById_startedAt_idx" ON "WorkflowAutomationRun"("startedById", "startedAt");

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "WorkflowAutomation" ADD CONSTRAINT "WorkflowAutomation_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "WorkflowAutomation" ADD CONSTRAINT "WorkflowAutomation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "WorkflowAutomationRun" ADD CONSTRAINT "WorkflowAutomationRun_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "WorkflowAutomation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "WorkflowAutomationRun" ADD CONSTRAINT "WorkflowAutomationRun_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "WorkflowAutomationRun" ADD CONSTRAINT "WorkflowAutomationRun_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
