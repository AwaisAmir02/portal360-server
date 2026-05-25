/**
 * Wipes tenant/application data from Postgres while keeping catalog plans + add-ons.
 * Run before a fresh Mongo → Postgres import.
 *
 * Usage: npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/reset-postgres-preserve-plans.ts
 */
import 'dotenv/config';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

const PRESERVE_TABLES = new Set(['Plan', 'PlanFeature', 'AddOn', '_prisma_migrations']);

async function main() {
  const prisma = createMigratePrisma();
  const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  `;

  const toTruncate = rows
    .map((r) => r.tablename)
    .filter((name) => !PRESERVE_TABLES.has(name))
    .sort();

  if (!toTruncate.length) {
    console.log('No tables to truncate.');
    await prisma.$disconnect();
    return;
  }

  console.log(`Truncating ${toTruncate.length} tables (keeping Plan, PlanFeature, AddOn)…`);

  for (const table of toTruncate) {
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE "${table}" CASCADE`);
    process.stdout.write('.');
  }

  console.log('\nDone. Plans and add-ons preserved.');
  const [plans, addons] = await Promise.all([
    prisma.plan.count(),
    prisma.addOn.count(),
  ]);
  console.log({ plans, addons });

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
