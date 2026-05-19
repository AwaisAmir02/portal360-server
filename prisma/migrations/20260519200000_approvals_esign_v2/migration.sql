-- ─── Approval enums ───────────────────────────────────────────────────────────
DO $$ BEGIN
  CREATE TYPE "ApprovalKind" AS ENUM ('INTERNAL', 'CLIENT');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ApprovalState" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ApproverState" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ApprovalRule" AS ENUM ('ANY', 'ALL', 'QUORUM_2', 'QUORUM_3');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ─── TaskApprovalRequest ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "TaskApprovalRequest" (
  "id"              TEXT NOT NULL,
  "taskId"          TEXT NOT NULL,
  "triggerStatusId" TEXT NOT NULL,
  "kind"            "ApprovalKind" NOT NULL,
  "state"           "ApprovalState" NOT NULL DEFAULT 'PENDING',
  "rule"            "ApprovalRule" NOT NULL DEFAULT 'ANY',
  "comments"        TEXT,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt"      TIMESTAMP(3),
  "resolvedBy"      TEXT,
  CONSTRAINT "TaskApprovalRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TaskApprovalRequest_taskId_state_idx" ON "TaskApprovalRequest"("taskId", "state");
CREATE INDEX IF NOT EXISTS "TaskApprovalRequest_triggerStatusId_idx" ON "TaskApprovalRequest"("triggerStatusId");

DO $$ BEGIN
  ALTER TABLE "TaskApprovalRequest"
    ADD CONSTRAINT "TaskApprovalRequest_taskId_fkey"
    FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "TaskApprovalRequest"
    ADD CONSTRAINT "TaskApprovalRequest_triggerStatusId_fkey"
    FOREIGN KEY ("triggerStatusId") REFERENCES "CustomTaskStatus"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ─── TaskApprovalApprover ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "TaskApprovalApprover" (
  "id"        TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "state"     "ApproverState" NOT NULL DEFAULT 'PENDING',
  "comment"   TEXT,
  "votedAt"   TIMESTAMP(3),
  CONSTRAINT "TaskApprovalApprover_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "TaskApprovalApprover"
    ADD CONSTRAINT "TaskApprovalApprover_requestId_userId_key" UNIQUE ("requestId", "userId");
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "TaskApprovalApprover_userId_idx" ON "TaskApprovalApprover"("userId");

DO $$ BEGIN
  ALTER TABLE "TaskApprovalApprover"
    ADD CONSTRAINT "TaskApprovalApprover_requestId_fkey"
    FOREIGN KEY ("requestId") REFERENCES "TaskApprovalRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "TaskApprovalApprover"
    ADD CONSTRAINT "TaskApprovalApprover_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ─── ESignFieldType widening ──────────────────────────────────────────────────
DO $$ BEGIN
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'STAMP';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'FULL_NAME';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'EMAIL_FIELD';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'TITLE';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'COMPANY';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'DATE_SIGNED';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'DATE_CUSTOM';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'NUMBER';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'PHONE';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'SSN_TFN';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'RADIO_GROUP';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'DROPDOWN';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'ATTACHMENT';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'FORMULA';
  ALTER TYPE "ESignFieldType" ADD VALUE IF NOT EXISTS 'HYPERLINK';
EXCEPTION WHEN others THEN NULL;
END $$;

-- ─── ESignAuditAction widening ────────────────────────────────────────────────
DO $$ BEGIN
  ALTER TYPE "ESignAuditAction" ADD VALUE IF NOT EXISTS 'CONSENT_GIVEN';
  ALTER TYPE "ESignAuditAction" ADD VALUE IF NOT EXISTS 'ACCESS_CODE_ENTERED';
  ALTER TYPE "ESignAuditAction" ADD VALUE IF NOT EXISTS 'OTP_VERIFIED';
  ALTER TYPE "ESignAuditAction" ADD VALUE IF NOT EXISTS 'ATTACHMENT_UPLOADED';
  ALTER TYPE "ESignAuditAction" ADD VALUE IF NOT EXISTS 'EXPIRY_EXTENDED';
  ALTER TYPE "ESignAuditAction" ADD VALUE IF NOT EXISTS 'DELEGATED';
EXCEPTION WHEN others THEN NULL;
END $$;

-- ─── ESignField new columns ───────────────────────────────────────────────────
DO $$ BEGIN
  ALTER TABLE "ESignField" ADD COLUMN "properties" JSONB;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignField" ADD COLUMN "conditional" JSONB;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

-- ─── ESignDocument new columns ────────────────────────────────────────────────
DO $$ BEGIN
  ALTER TABLE "ESignDocument" ADD COLUMN "message" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignDocument" ADD COLUMN "sourceFileId" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignDocument" ADD COLUMN "originalPdfHash" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignDocument" ADD COLUMN "signedPdfHash" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

-- ─── ESignSigner new columns ──────────────────────────────────────────────────
DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "roleColor" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "canDelegate" BOOLEAN NOT NULL DEFAULT false;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "delegatedFrom" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "isWitness" BOOLEAN NOT NULL DEFAULT false;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "accessCodeHash" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "requiresOtp" BOOLEAN NOT NULL DEFAULT false;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "phone" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "otpHash" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "otpExpiresAt" TIMESTAMP(3);
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "consentGivenAt" TIMESTAMP(3);
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "consentIp" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "geoCity" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "geoCountry" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "ESignSigner" ADD COLUMN "browserFpHash" TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;
