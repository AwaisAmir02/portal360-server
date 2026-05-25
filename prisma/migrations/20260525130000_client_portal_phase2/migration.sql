-- ── Worksheet sharing model ──────────────────────────────────────────────
CREATE TABLE "WorksheetAssignment" (
  "id"            TEXT NOT NULL,
  "worksheetId"   TEXT NOT NULL,
  "granteeUserId" TEXT NOT NULL,
  "clientId"      TEXT NOT NULL,
  "assignedById"  TEXT NOT NULL,
  "assignedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt"     TIMESTAMP(3),

  CONSTRAINT "WorksheetAssignment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorksheetAssignment_worksheetId_granteeUserId_key"
  ON "WorksheetAssignment" ("worksheetId", "granteeUserId");

CREATE INDEX "WorksheetAssignment_clientId_idx"
  ON "WorksheetAssignment" ("clientId");

CREATE INDEX "WorksheetAssignment_granteeUserId_idx"
  ON "WorksheetAssignment" ("granteeUserId");

ALTER TABLE "WorksheetAssignment"
  ADD CONSTRAINT "WorksheetAssignment_worksheetId_fkey"
  FOREIGN KEY ("worksheetId") REFERENCES "Worksheet"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorksheetAssignment"
  ADD CONSTRAINT "WorksheetAssignment_granteeUserId_fkey"
  FOREIGN KEY ("granteeUserId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorksheetAssignment"
  ADD CONSTRAINT "WorksheetAssignment_assignedById_fkey"
  FOREIGN KEY ("assignedById") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorksheetAssignment"
  ADD CONSTRAINT "WorksheetAssignment_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- ── CRM v2 field history ────────────────────────────────────────────────
CREATE TYPE "CrmEditActorKindV2" AS ENUM ('STAFF', 'USER', 'CLIENT_PORTAL', 'INVITE', 'SYSTEM');

CREATE TABLE "CrmFieldHistoryV2" (
  "id"           TEXT NOT NULL,
  "clientId"     TEXT NOT NULL,
  "resourceType" "CrmCustomFieldAttachToV2" NOT NULL,
  "resourceId"   TEXT NOT NULL,
  "fieldKey"     TEXT NOT NULL,
  "oldValue"     TEXT,
  "newValue"     TEXT,
  "actorUserId"  TEXT,
  "actorKind"    "CrmEditActorKindV2" NOT NULL,
  "reason"       TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "CrmFieldHistoryV2_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CrmFieldHistoryV2_clientId_resourceType_resourceId_createdAt_idx"
  ON "CrmFieldHistoryV2" ("clientId", "resourceType", "resourceId", "createdAt");

CREATE INDEX "CrmFieldHistoryV2_clientId_actorKind_createdAt_idx"
  ON "CrmFieldHistoryV2" ("clientId", "actorKind", "createdAt");

ALTER TABLE "CrmFieldHistoryV2"
  ADD CONSTRAINT "CrmFieldHistoryV2_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CrmFieldHistoryV2"
  ADD CONSTRAINT "CrmFieldHistoryV2_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
