-- CreateTable
CREATE TABLE "LodgementRecord" (
    "id" TEXT NOT NULL,
    "lodgementKey" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "lrn" TEXT,
    "paymentAmount" DOUBLE PRECISION,
    "paymentDate" TEXT,
    "paymentMethod" TEXT,
    "notes" TEXT,
    "lodgedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LodgementRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LodgementRecord_clientId_lodgementKey_key" ON "LodgementRecord"("clientId", "lodgementKey");

-- CreateIndex
CREATE INDEX "LodgementRecord_clientId_idx" ON "LodgementRecord"("clientId");
