import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class IntegrationNotificationService {
  private readonly logger = new Logger(IntegrationNotificationService.name);

  constructor(private readonly prisma: PrismaService) {}

  async notifyReauthRequired(
    clientId: string,
    provider: string,
    message: string,
  ): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: {
          clientId,
          event: 'integration_reauth_required',
          title: `${provider} Connection Issue`,
          body: message,
          type: 'integration',
        },
      });
    } catch (err) {
      this.logger.warn({
        msg: 'integration_notification_create_failed',
        clientId,
        provider,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
