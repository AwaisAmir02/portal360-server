-- CreateEnum
CREATE TYPE "AppPlatform" AS ENUM ('ANDROID', 'IOS');

-- CreateTable
CREATE TABLE "AppVersion" (
    "id" TEXT NOT NULL,
    "platform" "AppPlatform" NOT NULL,
    "minVersionCode" INTEGER NOT NULL DEFAULT 1,
    "latestVersionCode" INTEGER NOT NULL DEFAULT 1,
    "minVersionName" TEXT,
    "latestVersionName" TEXT,
    "forceUpdate" BOOLEAN NOT NULL DEFAULT false,
    "storeUrl" TEXT NOT NULL,
    "message" TEXT,
    "releaseNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AppVersion_platform_key" ON "AppVersion"("platform");

-- Seed conservative defaults so the API responds even before the admin sets values.
INSERT INTO "AppVersion" ("id", "platform", "minVersionCode", "latestVersionCode", "minVersionName", "latestVersionName", "forceUpdate", "storeUrl", "updatedAt")
VALUES
  ('seed_app_version_android', 'ANDROID', 1, 1, '1.0.0', '1.0.0', false, 'https://play.google.com/store/apps/details?id=com.tussledashboard', CURRENT_TIMESTAMP),
  ('seed_app_version_ios',     'IOS',     1, 1, '1.0.0', '1.0.0', false, 'https://apps.apple.com/app/idREPLACE_ME',                       CURRENT_TIMESTAMP)
ON CONFLICT ("platform") DO NOTHING;
