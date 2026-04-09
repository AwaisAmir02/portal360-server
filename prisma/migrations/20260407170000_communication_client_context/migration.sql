-- AlterTable
ALTER TABLE "CommunicationFile" ADD COLUMN     "crmEntityId" TEXT;

-- AlterTable
ALTER TABLE "CommunicationFolder" ADD COLUMN     "crmEntityId" TEXT;

-- AlterTable
ALTER TABLE "PortalCallLog" ADD COLUMN     "crmEntityId" TEXT;

-- CreateIndex
CREATE INDEX "CommunicationFile_clientId_crmEntityId_createdAt_idx" ON "CommunicationFile"("clientId", "crmEntityId", "createdAt");

-- CreateIndex
CREATE INDEX "CommunicationFolder_clientId_crmEntityId_idx" ON "CommunicationFolder"("clientId", "crmEntityId");

-- CreateIndex
CREATE INDEX "PortalCallLog_clientId_crmEntityId_startedAt_idx" ON "PortalCallLog"("clientId", "crmEntityId", "startedAt");

-- AddForeignKey
ALTER TABLE "CommunicationFolder" ADD CONSTRAINT "CommunicationFolder_crmEntityId_fkey" FOREIGN KEY ("crmEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunicationFile" ADD CONSTRAINT "CommunicationFile_crmEntityId_fkey" FOREIGN KEY ("crmEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalCallLog" ADD CONSTRAINT "PortalCallLog_crmEntityId_fkey" FOREIGN KEY ("crmEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
