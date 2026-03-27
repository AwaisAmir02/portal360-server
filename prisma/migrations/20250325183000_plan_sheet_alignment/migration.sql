-- Plan pricing sheet alignment
ALTER TABLE "Plan"
ADD COLUMN "launchPriceMonthly" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "launchPriceAnnual" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "discountPercentage" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "featuresJson" JSONB;

-- AddOn model alignment
ALTER TABLE "AddOn" RENAME COLUMN "type" TO "unit";
ALTER TABLE "AddOn" ADD COLUMN "description" TEXT;
