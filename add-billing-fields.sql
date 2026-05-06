-- Add billing fields to Task table (if they don't exist)
DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                   WHERE table_name='Task' AND column_name='billingMode') THEN
        ALTER TABLE "Task" ADD COLUMN "billingMode" TEXT DEFAULT 'time';
    END IF;
    
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                   WHERE table_name='Task' AND column_name='billingRate') THEN
        ALTER TABLE "Task" ADD COLUMN "billingRate" DECIMAL(10,2);
    END IF;
END $$;

-- Create BillingItem table (if it doesn't exist)
CREATE TABLE IF NOT EXISTS "BillingItem" (
  "id" TEXT NOT NULL PRIMARY KEY,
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

-- Create TaskBillingItem junction table (if it doesn't exist)
CREATE TABLE IF NOT EXISTS "TaskBillingItem" (
  "id" TEXT NOT NULL PRIMARY KEY,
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

-- Create indexes (if they don't exist)
CREATE INDEX IF NOT EXISTS "BillingItem_clientId_idx" ON "BillingItem"("clientId");
CREATE INDEX IF NOT EXISTS "BillingItem_clientId_isActive_idx" ON "BillingItem"("clientId", "isActive");
CREATE INDEX IF NOT EXISTS "TaskBillingItem_taskId_idx" ON "TaskBillingItem"("taskId");
CREATE INDEX IF NOT EXISTS "TaskBillingItem_billingItemId_idx" ON "TaskBillingItem"("billingItemId");
CREATE INDEX IF NOT EXISTS "Task_billingMode_idx" ON "Task"("billingMode");

-- Success message
DO $$ 
BEGIN
    RAISE NOTICE 'Billing tables and fields created successfully!';
END $$;
