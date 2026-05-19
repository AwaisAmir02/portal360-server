import 'dotenv/config';

export type MigrateConfig = {
  mongoUri: string;
  dryRun: boolean;
  tenantFilter?: string;
  skipXeroCache: boolean;
  /** Skip tenants that already have a mapped Client row (core pass). */
  skipCompleted: boolean;
  /** Only migrate integration tokens + xero_* / myob_* / quickbooks_* cache. */
  xeroOnly: boolean;
  batchSize: number;
};

export function loadConfig(argv = process.argv.slice(2)): MigrateConfig {
  const mongoUri =
    process.env.MONGO_MIGRATION_URI?.trim() ||
    process.env.MONGO_URI?.trim() ||
    process.env.AZURE_COSMOS_CONNECTIONSTRING?.trim();

  if (!mongoUri) {
    throw new Error(
      'Set MONGO_MIGRATION_URI (or MONGO_URI) — do not commit credentials to git.',
    );
  }

  const tenantArg = argv.find((a) => a.startsWith('--tenant='));
  const tenantFilter = tenantArg?.split('=')[1]?.trim() || undefined;

  return {
    mongoUri,
    dryRun: argv.includes('--dry-run'),
    tenantFilter,
    skipXeroCache: argv.includes('--skip-xero-cache'),
    skipCompleted: argv.includes('--skip-completed'),
    xeroOnly: argv.includes('--xero-only'),
    batchSize: Number(process.env.MONGO_MIGRATE_BATCH_SIZE || 800),
  };
}

export const SYSTEM_DBS = new Set(['admin', 'local', 'config']);
