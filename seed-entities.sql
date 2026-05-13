-- Add test CRM entities
-- First, get the client ID (replace with actual client ID from your database)

-- Insert Jennifer Copeland
INSERT INTO "CrmEntityV2" (
  id,
  "clientId",
  "createdById",
  "entityName",
  "entityType",
  email,
  status,
  "companyCategory",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid(),
  c.id,
  u.id,
  'Jennifer Copeland',
  'INDIVIDUAL',
  'jennifer.copeland@example.com',
  'ACTIVE',
  'Individual',
  NOW(),
  NOW()
FROM "Client" c
CROSS JOIN "User" u
WHERE u."clientId" = c.id
LIMIT 1;

-- Insert Lillian Ferrell
INSERT INTO "CrmEntityV2" (
  id,
  "clientId",
  "createdById",
  "entityName",
  "entityType",
  email,
  status,
  "companyCategory",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid(),
  c.id,
  u.id,
  'Lillian Ferrell',
  'INDIVIDUAL',
  'lillian.ferrell@example.com',
  'ACTIVE',
  'Individual',
  NOW(),
  NOW()
FROM "Client" c
CROSS JOIN "User" u
WHERE u."clientId" = c.id
LIMIT 1;

-- Insert ABC Pty Ltd
INSERT INTO "CrmEntityV2" (
  id,
  "clientId",
  "createdById",
  "entityName",
  "entityType",
  email,
  status,
  "companyCategory",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid(),
  c.id,
  u.id,
  'ABC Pty Ltd',
  'COMPANY',
  'contact@abcptyltd.com.au',
  'ACTIVE',
  'Private',
  NOW(),
  NOW()
FROM "Client" c
CROSS JOIN "User" u
WHERE u."clientId" = c.id
LIMIT 1;

-- Verify the entities were created
SELECT id, "entityName", "entityType", status FROM "CrmEntityV2" ORDER BY "createdAt" DESC LIMIT 3;
