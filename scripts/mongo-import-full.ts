/**
 * Full pipeline: reset Postgres (keep plans) → Mongo import → set all passwords.
 *
 * Requires MONGO_MIGRATION_URI (or MONGO_URI) in .env / .env.migrate
 *
 * Usage:
 *   npm run mongo:import:full
 */
import { execSync } from 'child_process';
import 'dotenv/config';

const TS_NODE =
  'npx ts-node --compiler-options \'{"module":"CommonJS"}\'';

function run(label: string, script: string, extraEnv?: Record<string, string>) {
  console.log(`\n=== ${label} ===\n`);
  execSync(`${TS_NODE} ${script}`, {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
    cwd: process.cwd(),
  });
}

async function main() {
  const mongoUri =
    process.env.MONGO_MIGRATION_URI?.trim() ||
    process.env.MONGO_URI?.trim() ||
    process.env.AZURE_COSMOS_CONNECTIONSTRING?.trim();

  if (!mongoUri) {
    throw new Error(
      'Set MONGO_MIGRATION_URI in .env (see .env.migrate.example).',
    );
  }

  const password = process.env.RESET_ALL_PASSWORDS?.trim() || 'Develive123';

  run('Reset Postgres (preserve plans)', 'scripts/reset-postgres-preserve-plans.ts');
  run('Mongo → Postgres core import', 'scripts/mongo-migrate/run.ts', {
    MONGO_MIGRATION_URI: mongoUri,
  });
  run('Set all user passwords', 'scripts/reset-all-user-passwords.ts', {
    RESET_ALL_PASSWORDS: password,
  });

  console.log('\nFull import complete.');
  console.log(`All migrated users can sign in with password: ${password}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
