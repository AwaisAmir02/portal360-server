-- AlterTable: add MFA method and phone verification fields to User (idempotent)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaMethod" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaPhone" TEXT;
