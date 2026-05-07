-- Add billing fields to Task table
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "billingMode" TEXT DEFAULT 'time';
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "billingRate" DECIMAL(10,2);
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "billingItemId" TEXT;

-- Create BillingItem table for value/item based billing
CREATE TABLE IF NOT EXISTS "BillingItem" (
  "id" TEXT NOT NULL PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "clientId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "unitPrice" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "accountCode" TEXT,
  "taxType" TEXT DEFAULT 'OUTPUT',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BillingItem_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Create TaskBillingItem junction table for many-to-many relationship
CREATE TABLE IF NOT EXISTS "TaskBillingItem" (
  "id" TEXT NOT NULL PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "taskId" TEXT NOT NULL,
  "billingItemId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "unitPrice" DECIMAL(10,2) NOT NULL,
  "discount" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "subtotal" DECIMAL(10,2) NOT NULL,
  "tax" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "total" DECIMAL(10,2) NOT NULL,
  "description" TEXT,
  "accountCode" TEXT,
  "taxType" TEXT,
  "isBilled" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskBillingItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "TaskBillingItem_billingItemId_fkey" FOREIGN KEY ("billingItemId") REFERENCES "BillingItem"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Create indexes
CREATE INDEX IF NOT EXISTS "BillingItem_clientId_idx" ON "BillingItem"("clientId");
CREATE INDEX IF NOT EXISTS "BillingItem_clientId_isActive_idx" ON "BillingItem"("clientId", "isActive");
CREATE INDEX IF NOT EXISTS "TaskBillingItem_taskId_idx" ON "TaskBillingItem"("taskId");
CREATE INDEX IF NOT EXISTS "TaskBillingItem_billingItemId_idx" ON "TaskBillingItem"("billingItemId");
CREATE INDEX IF NOT EXISTS "Task_billingMode_idx" ON "Task"("billingMode");
