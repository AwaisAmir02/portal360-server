-- CreateEnum
CREATE TYPE "SharedMailboxType" AS ENUM ('INTERNAL', 'CLIENT');

-- CreateEnum
CREATE TYPE "SharedMailboxTaskBillingType" AS ENUM ('TIME_BASED', 'VALUE_BASED');

-- AlterTable
ALTER TABLE "CommunicationFolder" ADD COLUMN     "isSystemLocked" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SharedMailbox"
ADD COLUMN     "mailboxType" "SharedMailboxType" NOT NULL DEFAULT 'INTERNAL',
ADD COLUMN     "crmEntityId" TEXT,
ADD COLUMN     "autoCreateTasks" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "defaultTaskAssigneeIds" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "defaultTaskDueDays" INTEGER,
ADD COLUMN     "defaultTaskBillingType" "SharedMailboxTaskBillingType" NOT NULL DEFAULT 'TIME_BASED',
ADD COLUMN     "defaultTaskValue" DECIMAL(18,2),
ADD COLUMN     "defaultTaskStatus" "TaskStatus" NOT NULL DEFAULT 'TODO',
ADD COLUMN     "defaultTaskPriority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
ADD COLUMN     "saveAttachmentsToFileCenter" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "fileCenterFolderId" TEXT,
ADD COLUMN     "fileCenterFolderLocked" BOOLEAN NOT NULL DEFAULT true;

-- CreateIndex
CREATE INDEX "SharedMailbox_clientId_mailboxType_idx" ON "SharedMailbox"("clientId", "mailboxType");

-- CreateIndex
CREATE INDEX "SharedMailbox_clientId_crmEntityId_idx" ON "SharedMailbox"("clientId", "crmEntityId");

-- AddForeignKey
ALTER TABLE "SharedMailbox" ADD CONSTRAINT "SharedMailbox_crmEntityId_fkey" FOREIGN KEY ("crmEntityId") REFERENCES "CrmEntityV2"("id") ON DELETE SET NULL ON UPDATE CASCADE;
