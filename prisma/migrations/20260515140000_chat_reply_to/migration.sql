-- AlterTable: Add replyToId for threaded chat replies
ALTER TABLE "TenantChatMessage" ADD COLUMN "replyToId" TEXT;

-- AddForeignKey
ALTER TABLE "TenantChatMessage" ADD CONSTRAINT "TenantChatMessage_replyToId_fkey"
  FOREIGN KEY ("replyToId") REFERENCES "TenantChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
