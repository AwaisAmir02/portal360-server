-- TenantChatMessage.replyToId: migration 20260515140000_chat_reply_to was recorded in
-- _prisma_migrations but the column/FK were never applied (drift). Safe to re-run.
-- Run: npm run db:repair-chat-reply-to

ALTER TABLE "TenantChatMessage" ADD COLUMN IF NOT EXISTS "replyToId" TEXT;

DO $$ BEGIN
  ALTER TABLE "TenantChatMessage" ADD CONSTRAINT "TenantChatMessage_replyToId_fkey"
    FOREIGN KEY ("replyToId") REFERENCES "TenantChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
