-- AlterTable: add MFA method and phone verification fields to User
ALTER TABLE "User"
ADD COLUMN "mfaMethod"   TEXT,
ADD COLUMN "mfaEnabled"  BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "mfaPhone"    TEXT;
