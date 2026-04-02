import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { IntegrationProvider } from '@prisma/client';
import { IntegrationTokenService } from './integration-token.service';
import { IntegrationsRepository } from './integrations.repository';

@Injectable()
export class IntegrationTokenRefreshJob {
  private readonly logger = new Logger(IntegrationTokenRefreshJob.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly tokens: IntegrationTokenService,
    private readonly config: ConfigService,
  ) {}

  @Cron(CronExpression.EVERY_6_HOURS)
  async refreshExpiringConnections() {
    const key = this.config.get<string>('integrations.encryptionKey')?.trim();
    if (!key) {
      this.logger.debug('integration_token_refresh_skipped_no_encryption_key');
      return;
    }

    const horizon = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const list =
      await this.repo.findManyConnectionsForProactiveTokenRefresh(horizon);

    let ok = 0;
    let failed = 0;
    for (const conn of list) {
      try {
        switch (conn.provider) {
          case IntegrationProvider.XERO:
            await this.tokens.ensureXeroAccessToken(conn);
            break;
          case IntegrationProvider.MYOB:
            await this.tokens.ensureMyobAccessToken(conn);
            break;
          case IntegrationProvider.QUICKBOOKS:
            await this.tokens.ensureQuickbooksAccessToken(conn);
            break;
          case IntegrationProvider.GMAIL:
            await this.tokens.ensureGmailAccessToken(conn);
            break;
          case IntegrationProvider.OUTLOOK:
            await this.tokens.ensureOutlookAccessToken(conn);
            break;
          default:
            continue;
        }
        ok += 1;
      } catch (e) {
        failed += 1;
        this.logger.warn({
          msg: 'integration_token_refresh_failed',
          connectionId: conn.id,
          provider: conn.provider,
          err: (e as Error).message,
        });
      }
    }

    if (list.length) {
      this.logger.log({
        msg: 'integration_token_refresh_sweep',
        checked: list.length,
        refreshed: ok,
        failed,
      });
    }
  }
}
