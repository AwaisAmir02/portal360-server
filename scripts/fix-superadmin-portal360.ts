import 'dotenv/config';
import { PrismaClient, TenantMemberKind, UserRole } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const PORTAL_SLUG = 'legacy-69a7d040819cfb58eeafea04-portal360-app';
const LEGACY_DB = '69a7d040819cfb58eeafea04_portal360_app';
const MAIN_EMAIL = 'superadmin@portal360.app';

async function main() {
  const p = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
  });

  const portalClient = await p.client.findUnique({ where: { slug: PORTAL_SLUG } });
  if (!portalClient) throw new Error(`Client not found: ${PORTAL_SLUG}`);

  const main = await p.user.findUnique({ where: { email: MAIN_EMAIL } });
  if (!main) throw new Error(`User not found: ${MAIN_EMAIL}`);

  const alias = await p.user.findFirst({
    where: {
      email: { contains: '69a7d040819cfb58eeafea04-portal360-app' },
      NOT: { id: main.id },
    },
  });

  // Legacy tenant "superadmin" = firm owner/staff — NOT platform ADMIN.
  await p.user.update({
    where: { id: main.id },
    data: {
      role: UserRole.USER,
      memberKind: TenantMemberKind.STAFF,
      clientId: portalClient.id,
      firstName: 'Portal',
      lastName: '360',
      fullName: 'Portal 360',
    },
  });

  if (alias) {
    await p.user.update({
      where: { id: alias.id },
      data: {
        email: `${alias.email}.archived-${Date.now()}`,
        isActive: false,
        clientId: null,
      },
    });
  }

  await p.$executeRawUnsafe(
    `DELETE FROM "_MongoMigrationMap" WHERE "legacyDb" = $1 AND "entityType" = 'migration_status' AND "legacyId" = 'core'`,
    LEGACY_DB,
  );

  const [tasks, entities, leads] = await Promise.all([
    p.task.count({ where: { clientId: portalClient.id } }),
    p.crmEntityV2.count({ where: { clientId: portalClient.id } }),
    p.crmLead.count({ where: { clientId: portalClient.id } }),
  ]);

  console.log(
    JSON.stringify(
      {
        fixed: true,
        loginEmail: MAIN_EMAIL,
        password: 'Devv2live123',
        role: 'USER (staff)',
        workspace: { name: portalClient.name, slug: portalClient.slug, tasks, entities, leads },
        note: 'Run task re-import next — Mongo has ~15k tasks, Postgres had only partial import.',
        aliasArchived: alias?.email ?? null,
      },
      null,
      2,
    ),
  );
  await p.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
