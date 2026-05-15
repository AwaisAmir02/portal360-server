-- Registered office / trading address + onboarding completion marker on Client.
-- Idempotent: safe if columns already exist.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Client' AND column_name = 'registeredAddressLine1'
  ) THEN
    ALTER TABLE "Client" ADD COLUMN "registeredAddressLine1" TEXT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Client' AND column_name = 'registeredCity'
  ) THEN
    ALTER TABLE "Client" ADD COLUMN "registeredCity" TEXT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Client' AND column_name = 'registeredState'
  ) THEN
    ALTER TABLE "Client" ADD COLUMN "registeredState" TEXT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Client' AND column_name = 'registeredPostcode'
  ) THEN
    ALTER TABLE "Client" ADD COLUMN "registeredPostcode" TEXT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Client' AND column_name = 'registeredCountry'
  ) THEN
    ALTER TABLE "Client" ADD COLUMN "registeredCountry" TEXT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Client' AND column_name = 'companyPhone'
  ) THEN
    ALTER TABLE "Client" ADD COLUMN "companyPhone" TEXT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Client' AND column_name = 'tradingName'
  ) THEN
    ALTER TABLE "Client" ADD COLUMN "tradingName" TEXT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Client' AND column_name = 'onboardingCompletedAt'
  ) THEN
    ALTER TABLE "Client" ADD COLUMN "onboardingCompletedAt" TIMESTAMP(3);
  END IF;
END $$;
