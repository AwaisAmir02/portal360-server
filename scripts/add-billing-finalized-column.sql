-- Add isBillingFinalized column to Task table if it doesn't exist
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "isBillingFinalized" BOOLEAN NOT NULL DEFAULT false;

-- Add billingFinalizedAt column to Task table if it doesn't exist
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "billingFinalizedAt" TIMESTAMP(3);
