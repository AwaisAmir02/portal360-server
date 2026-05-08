-- Add lodgementId column to Task table if it doesn't exist
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "lodgementId" TEXT;
