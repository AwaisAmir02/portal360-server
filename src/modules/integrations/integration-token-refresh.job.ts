import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import {
  IntegrationProvider,
  TenantRoutingMode,
  type IntegrationConnection,
} from '@prisma/client';
import { PrismaClientManager } from '../../prisma/prisma-client.manager';
import { IntegrationTokenService } from './integration-token.service';
import { IntegrationsRepository } from './integrations.repository';

@Injectable()
export class IntegrationTokenRefreshJob {
  private readonly logger = new Logger(IntegrationTokenRefreshJob.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly tokens: IntegrationTokenService,
    private readonly config: ConfigService,
    private readonly prismaManager: PrismaClientManager,
  ) {}

  @Cron('*/30 * * * *')
  async refreshExpiringConnections() {
    const key = this.config.get<string>('integrations.encryptionKey')?.trim();
    if (!key) {
      this.logger.debug('integration_token_refresh_skipped_no_encryption_key');
      return;
    }

    // Refresh tokens expiring within the next 45 minutes so the 30-min cron
    // always catches them before the 10-min skew window triggers a live refresh.
    const horizon = new Date(Date.now() + 45 * 60 * 1000);
    const sharedList =
      await this.repo.findManyConnectionsForProactiveTokenRefresh(horizon);

    let ok = 0;
    let failed = 0;
    for (const conn of sharedList) {
      const r = await this.refreshOneConnection(conn);
      ok += r.ok;
      failed += r.failed;
    }

    const dedicatedRows = await this.prismaManager
      .getSharedBase()
      .tenantDeployment.findMany({
        where: {
          routingMode: TenantRoutingMode.DEDICATED,
          dedicatedDatabaseUrl: { not: null },
        },
        select: { clientId: true },
      });

    let dedicatedChecked = 0;
    for (const row of dedicatedRows) {
      const prisma = await this.prismaManager.resolvePrismaForClient(
        row.clientId,
      );
      const list = await prisma.integrationConnection.findMany({
        where: {
          refreshTokenEnc: { not: null },
          OR: [{ tokenExpiresAt: null }, { tokenExpiresAt: { lte: horizon } }],
        },
      });
      dedicatedChecked += list.length;
      for (const conn of list) {
        const r = await this.refreshOneConnection(conn);
        ok += r.ok;
        failed += r.failed;
      }
    }

    const total = sharedList.length + dedicatedChecked;
    if (total) {
      this.logger.log({
        msg: 'integration_token_refresh_sweep',
        checked: total,
        refreshed: ok,
        failed,
        sharedPool: sharedList.length,
        dedicatedPools: dedicatedRows.length,
      });
    }
  }

  private async refreshOneConnection(conn: IntegrationConnection): Promise<{
    ok: number;
    failed: number;
  }> {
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
        case IntegrationProvider.XPM:
          await this.tokens.ensureXpmAccessToken(conn);
          break;
        default:
          return { ok: 0, failed: 0 };
      }
      return { ok: 1, failed: 0 };
    } catch (e) {
      this.logger.warn({
        msg: 'integration_token_refresh_failed',
        connectionId: conn.id,
        provider: conn.provider,
        err: (e as Error).message,
      });
      return { ok: 0, failed: 1 };
    }
  }
}
