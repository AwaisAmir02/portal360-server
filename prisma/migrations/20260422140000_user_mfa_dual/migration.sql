-- Add independent email and SMS MFA flags
ALTER TABLE "User"
ADD COLUMN IF NOT EXISTS "mfaEmailEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "mfaSmsEnabled"   BOOLEAN NOT NULL DEFAULT false;
