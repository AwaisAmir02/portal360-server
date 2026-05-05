-- Align CrmEntityV2 with prisma/schema.prisma: tax, compliance, entity subtype, and related
-- columns that were never added by an earlier migration. Uses IF NOT EXISTS for drifted DBs.

DO $$
BEGIN
  CREATE TYPE "CrmTrustSubTypeV2" AS ENUM (
    'FAMILY_TRUST',
    'UNIT_TRUST',
    'DISCRETIONARY_TRUST',
    'HYBRID_TRUST',
    'BARE_TRUST',
    'TESTAMENTARY_TRUST'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

ALTER TABLE "CrmEntityV2"
  ADD COLUMN IF NOT EXISTS "entitySubType" TEXT,
  ADD COLUMN IF NOT EXISTS "gstRegistered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "gstEffectiveDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "gstAccountingMethod" TEXT,
  ADD COLUMN IF NOT EXISTS "paygWithholdingRegDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "paygInstalmentRegistered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "paygInstalmentAmount" DECIMAL(18, 2),
  ADD COLUMN IF NOT EXISTS "fbtRegistered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "fbtYearEnd" TEXT,
  ADD COLUMN IF NOT EXISTS "fuelTaxCreditsRegistered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "exciseRegistered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "tparIndustry" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "div7aExposure" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "taxReturnType" TEXT,
  ADD COLUMN IF NOT EXISTS "lodgementDueDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "taxAgentLodgementStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "taxYearEnd" TEXT,
  ADD COLUMN IF NOT EXISTS "priorYearReturnStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "atoPaymentPlanActive" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "atoPaymentPlanAmount" DECIMAL(18, 2),
  ADD COLUMN IF NOT EXISTS "atoPaymentPlanFrequency" TEXT,
  ADD COLUMN IF NOT EXISTS "atoDebtFlag" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "trusteeType" TEXT,
  ADD COLUMN IF NOT EXISTS "trustDeedDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "fteMade" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "fteYearMade" TEXT,
  ADD COLUMN IF NOT EXISTS "interposedEntityElection" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "vestingDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "registeredOfficeAddress" TEXT,
  ADD COLUMN IF NOT EXISTS "principalPlaceOfBusiness" TEXT,
  ADD COLUMN IF NOT EXISTS "companySecretary" TEXT,
  ADD COLUMN IF NOT EXISTS "shareholderAgreementsFlag" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "corporateTrusteeFlag" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "smsfTrusteeStructure" TEXT,
  ADD COLUMN IF NOT EXISTS "auditorName" TEXT,
  ADD COLUMN IF NOT EXISTS "auditorRegNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "investmentStrategyDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "pensionPhaseFlag" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "tbaCapTrackingFlag" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "smsfAnnualReturnDueDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "partnershipAgreementDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "clientSinceDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "responsiblePartnerId" TEXT,
  ADD COLUMN IF NOT EXISTS "responsibleManagerId" TEXT,
  ADD COLUMN IF NOT EXISTS "billingContactId" TEXT,
  ADD COLUMN IF NOT EXISTS "feeArrangement" TEXT,
  ADD COLUMN IF NOT EXISTS "riskRating" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceOfFundsDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "kycVerifiedDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "kycMethod" TEXT,
  ADD COLUMN IF NOT EXISTS "countryOfTaxResidence" TEXT,
  ADD COLUMN IF NOT EXISTS "doubleTaxTreatyFlag" BOOLEAN NOT NULL DEFAULT false;

-- Optional columns that may already exist from older migrations; safe to skip if present.
ALTER TABLE "CrmEntityV2"
  ADD COLUMN IF NOT EXISTS "ausKey" TEXT,
  ADD COLUMN IF NOT EXISTS "trustSubType" "CrmTrustSubTypeV2",
  ADD COLUMN IF NOT EXISTS "notes" TEXT,
  ADD COLUMN IF NOT EXISTS "hourlyRate" DECIMAL(10, 2),
  ADD COLUMN IF NOT EXISTS "clientAlert" TEXT,
  ADD COLUMN IF NOT EXISTS "xeroContactId" TEXT;

CREATE INDEX IF NOT EXISTS "CrmEntityV2_clientId_xeroContactId_idx"
  ON "CrmEntityV2"("clientId", "xeroContactId");
