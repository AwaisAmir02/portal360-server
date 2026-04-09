-- AlterEnum (idempotent: safe if labels already exist on remote DB)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'IntegrationProvider'
      AND e.enumlabel = 'GMAIL'
  ) THEN
    ALTER TYPE "IntegrationProvider" ADD VALUE 'GMAIL';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    WHERE t.typname = 'IntegrationProvider'
      AND e.enumlabel = 'OUTLOOK'
  ) THEN
    ALTER TYPE "IntegrationProvider" ADD VALUE 'OUTLOOK';
  END IF;
END $$;
