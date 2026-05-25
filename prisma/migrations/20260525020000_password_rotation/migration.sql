-- Track password rotation so we can force a change after migration / admin reset
-- and prompt every PASSWORD_MAX_AGE_DAYS days.

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "passwordChangedAt"  TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
