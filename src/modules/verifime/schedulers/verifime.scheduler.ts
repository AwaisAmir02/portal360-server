import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  VerifimeFrequency,
  VerifimeOnboardingStatus,
  VerifimeOrderStatus,
  VerifimeScheduleStatus,
  VerifimeStripePaymentStatus,
  VerifimeTriggerSource,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { VerifimeService } from '../services/verifime.service';
import { VerifimeScheduleService } from '../services/verifime-schedule.service';
import { VerifimeNotificationService } from '../services/verifime-notification.service';

@Injectable()
export class VerifimeScheduler {
  private readonly logger = new Logger(VerifimeScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: VerifimeService,
    private readonly scheduleService: VerifimeScheduleService,
    private readonly notifications: VerifimeNotificationService,
  ) {}

  // ─── Hourly job ───────────────────────────────────────────────────────────

  @Cron('0 * * * *')
  async runHourlyJobs(): Promise<void> {
    await Promise.all([this.expireStuckOrders(), this.retryFailedInvites()]);
  }

  private async expireStuckOrders(): Promise<void> {
    const cutoff = new Date(Date.now() - 72 * 60 * 60 * 1000);
    try {
      const result = await this.prisma.verifimeOrder.updateMany({
        where: {
          verifimeStatus: { in: [VerifimeOrderStatus.INVITE_SENT, VerifimeOrderStatus.PROCESSING] },
          updatedAt: { lt: cutoff },
        },
        data: {
          verifimeStatus: VerifimeOrderStatus.EXPIRED,
          assessmentStatus: 'EXPIRED',
        },
      });
      if (result.count > 0) {
        this.logger.log(`Expired ${result.count} stuck orders`);
      }
    } catch (err) {
      this.logger.error(`expireStuckOrders error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async retryFailedInvites(): Promise<void> {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    try {
      const orders = await this.prisma.verifimeOrder.findMany({
        where: {
          verifimeStatus: VerifimeOrderStatus.PENDING_INVITE,
          stripePaymentStatus: VerifimeStripePaymentStatus.SUCCEEDED,
          createdAt: { lt: oneHourAgo },
          retryCount: { lt: 3 },
        },
        take: 20,
      });

      for (const order of orders) {
        const conn = await this.prisma.verifimeConnection.findUnique({ where: { clientId: order.clientId } });
        const orgCode = conn?.verifimeOrgCode ?? this.core.getDefaultOrgCode();
        if (!order.verifimeReferenceId) continue;

        try {
          const inviteId = await this.core.sendVerificationInvite({
            orgCode,
            email: order.endClientEmail,
            referenceId: order.verifimeReferenceId,
          });
          await this.prisma.verifimeOrder.update({
            where: { id: order.id },
            data: {
              verifimeInviteId: inviteId,
              verifimeStatus: VerifimeOrderStatus.INVITE_SENT,
              inviteSentAt: new Date(),
              retryCount: { increment: 1 },
              lastRetryAt: new Date(),
            },
          });
          this.logger.log(`Retry invite success for order ${order.id}`);
        } catch (err) {
          await this.prisma.verifimeOrder.update({
            where: { id: order.id },
            data: { retryCount: { increment: 1 }, lastRetryAt: new Date() },
          });
          this.logger.warn(`Retry invite failed for order ${order.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } catch (err) {
      this.logger.error(`retryFailedInvites error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ─── Daily job at 08:00 ───────────────────────────────────────────────────

  @Cron('0 8 * * *')
  async runDailyJobs(): Promise<void> {
    const activeConnections = await this.prisma.verifimeConnection.findMany({
      where: { isActive: true, onboardingStatus: VerifimeOnboardingStatus.CONNECTED },
    });

    for (const conn of activeConnections) {
      await this.processDailyForOrg(conn.clientId).catch((err) => {
        this.logger.error(`Daily job failed for org ${conn.clientId}: ${err instanceof Error ? err.message : String(err)}`);
      });
    }
  }

  private async processDailyForOrg(clientId: string): Promise<void> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const sevenDaysAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);

    const orgSettings = await this.prisma.verifimeSettings.findUnique({ where: { clientId } });
    const owner = await this.core.getOrganisationOwner(clientId);

    // A) Due schedules
    const dueSchedules = await this.prisma.verifimeClientSchedule.findMany({
      where: {
        clientId,
        status: VerifimeScheduleStatus.ACTIVE,
        nextDueDate: { lte: today },
      },
    });

    for (const schedule of dueSchedules) {
      if (orgSettings?.autoRunChecks) {
        await this.autoTriggerCheck(clientId, schedule, owner).catch((err) => {
          this.logger.error(`Auto-trigger failed for schedule ${schedule.id}: ${err instanceof Error ? err.message : String(err)}`);
        });
      } else {
        await this.markPendingConfirmation(clientId, schedule, owner);
      }
    }

    // B) Overdue schedules (7+ days past due)
    const overdueSchedules = await this.prisma.verifimeClientSchedule.findMany({
      where: {
        clientId,
        status: { in: [VerifimeScheduleStatus.ACTIVE, VerifimeScheduleStatus.PENDING_CONFIRMATION] },
        nextDueDate: { lte: sevenDaysAgo },
      },
    });

    for (const schedule of overdueSchedules) {
      const daysPastDue = Math.floor(
        (today.getTime() - (schedule.nextDueDate?.getTime() ?? today.getTime())) / (24 * 60 * 60 * 1000),
      );

      await this.prisma.verifimeClientSchedule.update({
        where: { id: schedule.id },
        data: { status: VerifimeScheduleStatus.OVERDUE },
      });

      if (owner) {
        await this.notifications.notifyCheckOverdue({
          userId: owner.id,
          userEmail: owner.email,
          clientId,
          clientName: schedule.clientName ?? schedule.clientEmail,
          crmEntityId: schedule.crmEntityId,
          daysPastDue,
        });
      }
    }
  }

  private async autoTriggerCheck(
    clientId: string,
    schedule: { id: string; crmEntityId: string; clientEmail: string; clientName: string | null; clientPhone: string | null; selectedChecks: string[]; favoriteChecks: string[]; verificationHistory: unknown },
    owner: { id: string; email: string } | null,
  ): Promise<void> {
    const conn = await this.prisma.verifimeConnection.findUnique({ where: { clientId } });
    if (!conn?.isActive) return;

    const orgCode = conn.verifimeOrgCode ?? this.core.getDefaultOrgCode();
    const pricing = await this.core.getPricing();
    const priceMap = new Map(pricing.map((p) => [p.type, p]));
    const checkTypes = schedule.selectedChecks;

    if (!checkTypes.length) {
      this.logger.warn(`Auto-trigger skipped for schedule ${schedule.id}: no checks selected`);
      return;
    }

    const verificationItems: object[] = [];
    let totalAmount = 0;
    for (const type of checkTypes) {
      const p = priceMap.get(type);
      if (!p || p.isPOA || !p.price) continue;
      const price = Number(p.price);
      totalAmount += price;
      verificationItems.push({ type: p.type, label: p.label, price, quantity: 1 });
    }

    const referenceId = this.core.buildReferenceId(clientId);

    // ── PAYMENT BYPASS ─────────────────────────────────────────────────────────
    // Stripe auto-charge is currently disabled (VERIFIME_PAYMENT_ENABLED != 'true').
    // Skip the Stripe payment step and proceed directly to order + invite dispatch.
    // To re-enable: set VERIFIME_PAYMENT_ENABLED=true in the environment.
    let paymentIntentId: string;
    if (!this.core.isPaymentEnabled()) {
      paymentIntentId = 'payment_bypassed';
      totalAmount = 0; // no charge when payment is bypassed
    } else {
      if (totalAmount === 0) {
        this.logger.warn(`Auto-trigger skipped for schedule ${schedule.id}: total is zero`);
        return;
      }

      const org = await this.prisma.client.findUnique({ where: { id: clientId } });
      const idempotencyKey = `charge_${referenceId}`;
      try {
        const pi = await this.core.createPaymentIntent({
          amountCents: Math.round(totalAmount * 100),
          currency: 'aud',
          customerId: org?.stripeCustomerId ?? null,
          description: `VerifiMe Auto Check — ${schedule.clientName ?? schedule.clientEmail} (${referenceId})`,
          metadata: {
            portalReference: referenceId,
            crmEntityId: schedule.crmEntityId,
            organisationId: clientId,
            type: 'verifime_order',
            trigger: 'auto',
          },
          idempotencyKey,
        });

        if (pi.status !== 'succeeded') {
          this.logger.warn(`Auto-trigger payment not immediately succeeded for schedule ${schedule.id}: ${pi.status}. Skipping.`);
          return;
        }

        paymentIntentId = pi.id;
      } catch (err) {
        this.logger.error(`Auto-trigger Stripe charge failed for schedule ${schedule.id}: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    // ── END PAYMENT BYPASS ─────────────────────────────────────────────────────

    const order = await this.prisma.verifimeOrder.create({
      data: {
        clientId,
        crmEntityId: schedule.crmEntityId,
        createdByUserId: owner?.id ?? (await this.getAnyOrgUser(clientId)),
        endClientEmail: schedule.clientEmail,
        endClientName: schedule.clientName,
        endClientPhone: schedule.clientPhone,
        verificationItems: verificationItems as object,
        totalAmount,
        stripePaymentIntentId: paymentIntentId,
        stripePaymentStatus: VerifimeStripePaymentStatus.SUCCEEDED,
        verifimeReferenceId: referenceId,
        verifimeStatus: VerifimeOrderStatus.PENDING_INVITE,
        triggeredBy: VerifimeTriggerSource.AUTO,
      },
    });

    await this.prisma.verifimeCheckResult.create({
      data: {
        orderId: order.id,
        clientId,
        crmEntityId: schedule.crmEntityId,
        scheduleId: schedule.id,
        triggeredBy: VerifimeTriggerSource.AUTO,
        overallStatus: 'PROCESSING',
      },
    });

    try {
      const inviteId = await this.core.sendVerificationInvite({
        orgCode,
        email: schedule.clientEmail,
        referenceId,
      });
      await this.prisma.verifimeOrder.update({
        where: { id: order.id },
        data: {
          verifimeInviteId: inviteId,
          verifimeStatus: VerifimeOrderStatus.INVITE_SENT,
          inviteSentAt: new Date(),
        },
      });
    } catch (err) {
      this.logger.warn(
        `Auto-trigger invite failed for order ${order.id} (charge succeeded — manual review needed): ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.prisma.verifimeOrder.update({
        where: { id: order.id },
        data: { verifimeStatus: VerifimeOrderStatus.FAILED },
      });
    }

    const orgSettings = await this.prisma.verifimeSettings.findUnique({ where: { clientId } });
    const freq = orgSettings?.verificationFrequency ?? VerifimeFrequency.YEARLY;
    const now = new Date();
    const nextDue = freq !== VerifimeFrequency.ONE_TIME ? this.scheduleService.calcNextDue(now, freq) : null;

    const history = (schedule.verificationHistory as Array<object>) ?? [];
    history.push({
      orderId: order.id,
      runDate: now.toISOString(),
      overallStatus: 'processing',
      totalAmount,
      triggeredBy: 'auto',
    });

    await this.prisma.verifimeClientSchedule.update({
      where: { id: schedule.id },
      data: {
        lastVerificationDate: now,
        nextDueDate: nextDue,
        status: freq === VerifimeFrequency.ONE_TIME ? VerifimeScheduleStatus.ONE_TIME_DONE : VerifimeScheduleStatus.ACTIVE,
        verificationHistory: history as object,
      },
    });

    await this.prisma.verifimeConnection.update({
      where: { clientId },
      data: { totalOrders: { increment: 1 }, totalSpent: { increment: totalAmount } },
    });
  }

  private async markPendingConfirmation(
    clientId: string,
    schedule: { id: string; crmEntityId: string; clientName: string | null; clientEmail: string },
    owner: { id: string; email: string } | null,
  ): Promise<void> {
    await this.prisma.verifimeClientSchedule.update({
      where: { id: schedule.id },
      data: {
        status: VerifimeScheduleStatus.PENDING_CONFIRMATION,
        pendingConfirmationSince: new Date(),
      },
    });

    if (owner) {
      await this.notifications.notifyConfirmationRequired({
        userId: owner.id,
        userEmail: owner.email,
        clientId,
        clientName: schedule.clientName ?? schedule.clientEmail,
        crmEntityId: schedule.crmEntityId,
      });
    }
  }

  private async getAnyOrgUser(clientId: string): Promise<string> {
    const user = await this.prisma.user.findFirst({ where: { clientId } });
    if (!user) throw new Error(`No user found for org ${clientId}`);
    return user.id;
  }
}
