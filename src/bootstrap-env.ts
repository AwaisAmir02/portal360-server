import { Logger } from '@nestjs/common';
import { validateEnv } from './config/env.validation';

const logger = new Logger('BootstrapEnv');

/**
 * Fail fast on misconfiguration (before Nest bootstraps heavy modules).
 * AppModule still runs ConfigModule validation — this duplicates checks for clearer logs.
 */
export function assertProductionEnvOrExit(): void {
  if (process.env.NODE_ENV !== 'production') {
    return;
  }
  if (process.env.SKIP_ENV_VALIDATION === '1') {
    logger.warn(
      'SKIP_ENV_VALIDATION=1 — env validation skipped (avoid in real production)',
    );
    return;
  }
  try {
    validateEnv(process.env as Record<string, unknown>);
    logger.log('Environment validation passed');
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const detail = `Missing or invalid environment variables — fix Azure App Settings / Key Vault: ${msg}`;
    logger.error(detail);
    // Duplicate to stdout — Winston may not flush before process.exit(1) in containers.
    console.error('[portal360-backend] Env validation failed:', detail);
    process.exit(1);
  }
}
