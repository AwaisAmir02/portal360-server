-- AI Automation v2: new trigger types, FAILED status, AiConnectionLog model

-- Add new enum values to WorkflowTriggerType
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'TASK_OVERDUE';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'TASK_STATUS_CHANGED';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'CLIENT_ADDED';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'CLIENT_STATUS_CHANGED';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'EMAIL_RECEIVED';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'NOTE_ADDED';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'CRM_ACTIVITY';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'SCHEDULED';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'MESSAGE_RECEIVED';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'FOLLOWUP_CREATED';
ALTER TYPE "WorkflowTriggerType" ADD VALUE IF NOT EXISTS 'REMINDER_TRIGGERED';

-- Add FAILED to WorkflowAutomationStatus
ALTER TYPE "WorkflowAutomationStatus" ADD VALUE IF NOT EXISTS 'FAILED';

-- Create AiConnectionLog model
CREATE TABLE IF NOT EXISTS "AiConnectionLog" (
    "id"           TEXT        NOT NULL,
    "clientId"     TEXT        NOT NULL,
    "testedById"   TEXT        NOT NULL,
    "success"      BOOLEAN     NOT NULL,
    "deployment"   TEXT,
    "apiVersion"   TEXT,
    "errorMessage" TEXT,
    "latencyMs"    INTEGER,
    "testedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiConnectionLog_pkey" PRIMARY KEY ("id")
);

-- Foreign keys for AiConnectionLog
DO $$ BEGIN
ALTER TABLE "AiConnectionLog" ADD CONSTRAINT "AiConnectionLog_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
ALTER TABLE "AiConnectionLog" ADD CONSTRAINT "AiConnectionLog_testedById_fkey"
    FOREIGN KEY ("testedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- Index for querying logs by client
CREATE INDEX IF NOT EXISTS "AiConnectionLog_clientId_testedAt_idx"
    ON "AiConnectionLog"("clientId", "testedAt");
