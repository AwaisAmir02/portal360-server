import { MongoClient } from 'mongodb';
import { loadConfig, SYSTEM_DBS } from './lib/config';
import { createMigratePrisma } from './lib/prisma-client';
import { migrateTenant } from './migrate-tenant';

async function main() {
  const config = loadConfig();
  const prisma = createMigratePrisma();
  const mongo = new MongoClient(config.mongoUri);

  console.log(
    `\nMongo → Postgres migration${config.dryRun ? ' (DRY RUN)' : ''}${
      config.tenantFilter ? ` tenant=${config.tenantFilter}` : ''
    }\n`,
  );

  await mongo.connect();
  const { databases } = await mongo.db().admin().listDatabases();

  const tenantDbs = databases
    .map((d) => d.name)
    .filter((name) => !SYSTEM_DBS.has(name))
    .filter((name) => !config.tenantFilter || name === config.tenantFilter)
    .sort();

  if (!tenantDbs.length) {
    throw new Error('No tenant databases matched');
  }

  console.log(`Found ${tenantDbs.length} tenant database(s)\n`);

  const summary: Record<string, Record<string, number>> = {};

  for (const dbName of tenantDbs) {
    process.stdout.write(`→ ${dbName} ... `);
    try {
      const stats = await migrateTenant(prisma, mongo.db(dbName), dbName, config);
      summary[dbName] = stats;
      const parts = Object.entries(stats)
        .filter(([, v]) => v > 0)
        .slice(0, 8)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ');
      console.log(parts || 'ok');
    } catch (err) {
      console.log('FAILED');
      console.error(err);
    }
  }

  if (!config.dryRun) {
    const [users, clients, tasks, entities, synced] = await Promise.all([
      prisma.user.count(),
      prisma.client.count(),
      prisma.task.count(),
      prisma.crmEntityV2.count(),
      prisma.syncedExternalRecord.count(),
    ]);
    console.log('\nPostgres totals:', { users, clients, tasks, entities, synced });
  }

  await mongo.close();
  await prisma.$disconnect();
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
