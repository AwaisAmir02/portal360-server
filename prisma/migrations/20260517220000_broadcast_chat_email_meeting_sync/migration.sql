-- Sync schema: broadcast, chat channels, email message marks, meeting platform fields.
-- Idempotent (IF NOT EXISTS) for safe deploy on partially-updated databases.

-- Enums
DO $$ BEGIN
  CREATE TYPE "MeetingPlatform" AS ENUM ('PORTAL360', 'TEAMS', 'GOOGLE_MEET', 'ZOOM', 'EXTERNAL');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "BroadcastStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'SENDING', 'SENT', 'FAILED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "BroadcastRecipientStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'BOUNCED', 'UNSUBSCRIBED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- EmailMessage
ALTER TABLE "EmailMessage" ADD COLUMN IF NOT EXISTS "markLabel" TEXT;
ALTER TABLE "EmailMessage" ADD COLUMN IF NOT EXISTS "markedEntityId" TEXT;

-- Meeting
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "externalLink" TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "markLabel" TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "markedEntityId" TEXT;
ALTER TABLE "Meeting" ADD COLUMN IF NOT EXISTS "tags" TEXT[];

DO $$ BEGIN
  ALTER TABLE "Meeting" ADD COLUMN "platform" "MeetingPlatform" NOT NULL DEFAULT 'PORTAL360';
EXCEPTION
  WHEN duplicate_column THEN NULL;
END $$;

-- Broadcast
CREATE TABLE IF NOT EXISTS "Broadcast" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "bodyHtml" TEXT NOT NULL,
    "bodyText" TEXT,
    "status" "BroadcastStatus" NOT NULL DEFAULT 'DRAFT',
    "scheduledAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Broadcast_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "BroadcastRecipient" (
    "id" TEXT NOT NULL,
    "broadcastId" TEXT NOT NULL,
    "entityId" TEXT,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "status" "BroadcastRecipientStatus" NOT NULL DEFAULT 'PENDING',
    "sentAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BroadcastRecipient_pkey" PRIMARY KEY ("id")
);

-- Chat channels
CREATE TABLE IF NOT EXISTS "ChatChannel" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ChatChannel_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ChatChannelMember" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatChannelMember_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE INDEX IF NOT EXISTS "Broadcast_clientId_status_idx" ON "Broadcast"("clientId", "status");
CREATE INDEX IF NOT EXISTS "Broadcast_clientId_createdById_idx" ON "Broadcast"("clientId", "createdById");
CREATE INDEX IF NOT EXISTS "Broadcast_scheduledAt_idx" ON "Broadcast"("scheduledAt");
CREATE INDEX IF NOT EXISTS "BroadcastRecipient_broadcastId_status_idx" ON "BroadcastRecipient"("broadcastId", "status");
CREATE INDEX IF NOT EXISTS "BroadcastRecipient_entityId_idx" ON "BroadcastRecipient"("entityId");
CREATE INDEX IF NOT EXISTS "ChatChannel_clientId_isArchived_idx" ON "ChatChannel"("clientId", "isArchived");
CREATE UNIQUE INDEX IF NOT EXISTS "ChatChannel_clientId_name_key" ON "ChatChannel"("clientId", "name");
CREATE INDEX IF NOT EXISTS "ChatChannelMember_userId_idx" ON "ChatChannelMember"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "ChatChannelMember_channelId_userId_key" ON "ChatChannelMember"("channelId", "userId");
CREATE INDEX IF NOT EXISTS "Meeting_clientId_createdById_idx" ON "Meeting"("clientId", "createdById");

-- Foreign keys
DO $$ BEGIN
  ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_markedEntityId_fkey" FOREIGN KEY ("markedEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Broadcast" ADD CONSTRAINT "Broadcast_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Broadcast" ADD CONSTRAINT "Broadcast_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BroadcastRecipient" ADD CONSTRAINT "BroadcastRecipient_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "Broadcast"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "BroadcastRecipient" ADD CONSTRAINT "BroadcastRecipient_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ChatChannel" ADD CONSTRAINT "ChatChannel_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ChatChannel" ADD CONSTRAINT "ChatChannel_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ChatChannelMember" ADD CONSTRAINT "ChatChannelMember_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "ChatChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ChatChannelMember" ADD CONSTRAINT "ChatChannelMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_markedEntityId_fkey" FOREIGN KEY ("markedEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
