import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { VerifimeOrderStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { VerifimeService } from './verifime.service';

@Injectable()
export class VerifimeCronService {
  private readonly logger = new Logger(VerifimeCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly verifimeService: VerifimeService,
  ) {}

  /** Runs every hour: expires stale orders and retries failed invites. */
  @Cron(CronExpression.EVERY_HOUR)
  async runBackgroundChecks() {
    this.logger.log('[VerifiMe Cron] Running background checks...');
    await Promise.all([this.expireStaleOrders(), this.retryFailedInvites()]);
  }

  private async expireStaleOrders() {
    const cutoff = new Date(Date.now() - 72 * 60 * 60 * 1000);
    const { count } = await this.prisma.verifimeOrder.updateMany({
      where: {
        verifimeStatus: {
          in: [VerifimeOrderStatus.INVITE_SENT, VerifimeOrderStatus.PROCESSING],
        },
        updatedAt: { lt: cutoff },
      },
      data: {
        verifimeStatus: VerifimeOrderStatus.EXPIRED,
        assessmentStatus: 'EXPIRED',
        expiredAt: new Date(),
      },
    });
    if (count > 0) {
      this.logger.log(`[VerifiMe Cron] Expired ${count} stale order(s)`);
    }
  }

  private async retryFailedInvites() {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const stuckOrders = await this.prisma.verifimeOrder.findMany({
      where: {
        verifimeStatus: VerifimeOrderStatus.PENDING_INVITE,
        stripePaymentStatus: 'SUCCEEDED',
        retryCount: { lt: 3 },
        createdAt: { lt: oneHourAgo },
      },
      take: 20,
      include: {
        client: {
          include: { verifimeConnection: true },
        },
      },
    });

    for (const order of stuckOrders) {
      try {
        const orgCode = order.client.verifimeConnection?.verifimeOrgCode ?? undefined;
        const result = await this.verifimeService.sendVerificationInvite({
          orgCode,
          endClientEmail: order.endClientEmail,
          referenceId: order.verifimeReferenceId ?? '',
        });

        await this.prisma.verifimeOrder.update({
          where: { id: order.id },
          data: {
            verifimeStatus: result.success
              ? VerifimeOrderStatus.INVITE_SENT
              : VerifimeOrderStatus.PENDING_INVITE,
            retryCount: { increment: 1 },
            lastRetryAt: new Date(),
          },
        });

        if (result.success) {
          this.logger.log(`[VerifiMe Cron] Retry invite succeeded for order ${order.id}`);
        }
      } catch (err) {
        this.logger.error(
          `[VerifiMe Cron] Retry failed for order ${order.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
}
