-- CreateEnum
CREATE TYPE "TenantMemberKind" AS ENUM ('STAFF', 'CLIENT_PORTAL');

-- AlterTable
ALTER TABLE "TeamInvite" ADD COLUMN "memberKind" "TenantMemberKind" NOT NULL DEFAULT 'STAFF';

-- AlterTable
ALTER TABLE "User" ADD COLUMN "memberKind" "TenantMemberKind";

UPDATE "User" SET "memberKind" = 'STAFF' WHERE "role" = 'CLIENT';
