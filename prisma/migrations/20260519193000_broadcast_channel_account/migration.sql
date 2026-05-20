-- Migration: broadcast-channel-account
--
-- Adds channel metadata and an optional source mailbox for Communication
-- Center broadcasts so users can choose whether a broadcast is an email or
-- a message draft, and which mailbox email broadcasts should send from.

DO $$
BEGIN
  CREATE TYPE "BroadcastChannel" AS ENUM ('EMAIL', 'MESSAGE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "Broadcast"
  ADD COLUMN IF NOT EXISTS "channel" "BroadcastChannel" NOT NULL DEFAULT 'EMAIL',
  ADD COLUMN IF NOT EXISTS "emailAccountId" TEXT;

CREATE INDEX IF NOT EXISTS "Broadcast_clientId_channel_idx"
  ON "Broadcast"("clientId", "channel");

CREATE INDEX IF NOT EXISTS "Broadcast_emailAccountId_idx"
  ON "Broadcast"("emailAccountId");

DO $$
BEGIN
  ALTER TABLE "Broadcast"
    ADD CONSTRAINT "Broadcast_emailAccountId_fkey"
    FOREIGN KEY ("emailAccountId") REFERENCES "EmailAccount"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
