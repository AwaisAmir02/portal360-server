-- CreateTable
CREATE TABLE IF NOT EXISTS "TenantChatMessage" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "roomKey" TEXT NOT NULL DEFAULT 'general',
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantChatMessage_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "TenantChatMessage" ADD CONSTRAINT "TenantChatMessage_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AddForeignKey
DO $$ BEGIN
ALTER TABLE "TenantChatMessage" ADD CONSTRAINT "TenantChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TenantChatMessage_clientId_roomKey_createdAt_idx" ON "TenantChatMessage"("clientId", "roomKey", "createdAt");
