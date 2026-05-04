#!/bin/bash
# Run this whenever login fails with "column User.mfaEnabled does not exist"
# Uses IF NOT EXISTS so it's safe to run multiple times
echo "Applying MFA columns (idempotent)..."

npx prisma db execute --stdin << 'SQL'
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaEnabled"      BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaMethod"        TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaPhone"         TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaEmailEnabled"  BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaTotpEnabled"   BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaSecret"        TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaBackupCodes"   TEXT[];

CREATE TABLE IF NOT EXISTS "Passkey" (
  "id"           TEXT NOT NULL,
  "userId"       TEXT NOT NULL,
  "credentialId" TEXT NOT NULL,
  "publicKey"    TEXT NOT NULL,
  "counter"      BIGINT NOT NULL DEFAULT 0,
  "name"         TEXT NOT NULL DEFAULT 'My Passkey',
  "transports"   JSONB,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt"   TIMESTAMP(3),
  CONSTRAINT "Passkey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Passkey_credentialId_key" ON "Passkey"("credentialId");
CREATE INDEX IF NOT EXISTS "Passkey_userId_idx" ON "Passkey"("userId");
ALTER TABLE "Passkey" ADD CONSTRAINT IF NOT EXISTS "Passkey_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
SQL

echo "Done. Try logging in again."
