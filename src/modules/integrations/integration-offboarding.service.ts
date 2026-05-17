import { Injectable, Logger } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { XeroIntegrationService } from './xero/xero-integration.service';

/**
 * Disconnects third-party integrations when a workspace subscription ends.
 * Required for Xero Marketplace off-boarding (auto-disconnect on churn).
 */
@Injectable()
export class IntegrationOffboardingService {
  private readonly logger = new Logger(IntegrationOffboardingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly xero: XeroIntegrationService,
  ) {}

  async onSubscriptionEnded(clientId: string, reason: string): Promise<void> {
    const xeroConn = await this.prisma.integrationConnection.findFirst({
      where: { clientId, provider: IntegrationProvider.XERO },
      select: { id: true },
    });
    if (!xeroConn) return;

    try {
      await this.xero.disconnectForClient(clientId, reason);
      this.logger.log({ msg: 'integration_offboarding_xero_disconnected', clientId, reason });
    } catch (err) {
      this.logger.warn({
        msg: 'integration_offboarding_xero_failed',
        clientId,
        reason,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
