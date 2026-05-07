-- PortalCallLog was never created in an earlier migration (repo gap).
-- Creates the table *without* crmEntityId so 20260407170000_communication_client_context can ALTER it.
-- Run: npm run db:repair-portal-call-log
-- Then: npx prisma migrate resolve --rolled-back 20260407170000_communication_client_context --config ./prisma.config.ts
-- Then: npm run prisma:migrate:deploy

DO $$ BEGIN
  CREATE TYPE "PortalCallKind" AS ENUM ('audio', 'video');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PortalCallDirection" AS ENUM ('outgoing', 'incoming');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PortalCallOutcome" AS ENUM ('completed', 'missed', 'cancelled', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "PortalCallLog" (
  "id" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "peerUserId" TEXT,
  "peerName" TEXT NOT NULL,
  "roomId" TEXT NOT NULL,
  "kind" "PortalCallKind" NOT NULL,
  "direction" "PortalCallDirection" NOT NULL,
  "outcome" "PortalCallOutcome" NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "durationSec" INTEGER,
  CONSTRAINT "PortalCallLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PortalCallLog_clientId_userId_startedAt_idx" ON "PortalCallLog"("clientId", "userId", "startedAt");
CREATE INDEX IF NOT EXISTS "PortalCallLog_roomId_idx" ON "PortalCallLog"("roomId");

DO $$ BEGIN
  ALTER TABLE "PortalCallLog" ADD CONSTRAINT "PortalCallLog_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PortalCallLog" ADD CONSTRAINT "PortalCallLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
