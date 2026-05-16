import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

const REQUIRED_ENV_VARS = [
  'XERO_CLIENT_ID',
  'XERO_CLIENT_SECRET',
  'XERO_REDIRECT_URI',
  'XERO_WEBHOOK_KEY',
  'INTEGRATION_ENCRYPTION_KEY',
] as const;

/**
 * Validates all required Xero env vars at module startup — fatal if any are missing.
 * This runs before any Xero service handles a request, so misconfiguration is
 * caught immediately rather than surfaced as a cryptic runtime error.
 */
@Injectable()
export class XeroConfigService implements OnModuleInit {
  private readonly logger = new Logger(XeroConfigService.name);

  onModuleInit(): void {
    const missing: string[] = [];
    for (const key of REQUIRED_ENV_VARS) {
      const value = process.env[key]?.trim();
      if (!value) missing.push(key);
    }

    if (missing.length > 0) {
      const msg = `[XeroConfigService] FATAL: missing required env vars: ${missing.join(', ')}. Set these before starting the server.`;
      this.logger.error(msg);
      throw new Error(msg);
    }

    this.logger.log('Xero environment configuration validated OK');
  }
}
