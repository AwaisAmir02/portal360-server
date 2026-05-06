-- Add TOTP MFA flag to User
ALTER TABLE "User"
ADD COLUMN IF NOT EXISTS "mfaTotpEnabled" BOOLEAN NOT NULL DEFAULT false;

-- Create Passkey table for WebAuthn credentials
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

DO $$ BEGIN
  ALTER TABLE "Passkey" ADD CONSTRAINT "Passkey_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
