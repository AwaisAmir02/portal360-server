-- AlterTable
ALTER TABLE "User" ADD COLUMN "fullName" TEXT,
ADD COLUMN "profileImage" TEXT,
ADD COLUMN "phone" TEXT,
ADD COLUMN "dateOfBirth" TIMESTAMP(3),
ADD COLUMN "companySize" TEXT,
ADD COLUMN "designation" TEXT,
ADD COLUMN "country" TEXT,
ADD COLUMN "timezone" TEXT,
ADD COLUMN "profileCompleted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Client" ADD COLUMN "industry" TEXT,
ADD COLUMN "companySize" TEXT,
ADD COLUMN "logo" TEXT,
ADD COLUMN "website" TEXT;
