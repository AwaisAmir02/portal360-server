-- Idempotent repair: User MFA columns + Passkey table (matches Prisma migrations
-- 20260422120000, 20260422140000, 20260422160000).
--
-- Use when login fails with: column User.mfaEnabled does not exist
-- but `prisma migrate deploy` reports "No pending migrations" (schema drift).
--
-- Run ONLY against the same database your API uses (verify in Azure App Settings → DATABASE_URL).
-- Safe to re-run: uses IF NOT EXISTS / guarded constraint add.

-- ── User MFA scalars ─────────────────────────────────────────────────────────
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaMethod" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaPhone" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaEmailEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaSmsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaTotpEnabled" BOOLEAN NOT NULL DEFAULT false;

-- ── Passkey (WebAuthn) ──────────────────────────────────────────────────────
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

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Passkey_userId_fkey'
  ) THEN
    ALTER TABLE "Passkey"
      ADD CONSTRAINT "Passkey_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
