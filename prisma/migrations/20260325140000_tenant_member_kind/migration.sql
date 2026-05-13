-- CreateEnum
DO $$ BEGIN
CREATE TYPE "TenantMemberKind" AS ENUM ('STAFF', 'CLIENT_PORTAL');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- AlterTable
ALTER TABLE "TeamInvite" ADD COLUMN "memberKind" "TenantMemberKind" NOT NULL DEFAULT 'STAFF';

-- AlterTable
ALTER TABLE "User" ADD COLUMN "memberKind" "TenantMemberKind";

UPDATE "User" SET "memberKind" = 'STAFF' WHERE "role" = 'CLIENT';
