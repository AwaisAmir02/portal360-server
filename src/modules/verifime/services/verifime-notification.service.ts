import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../redis/redis.service';
import { EmailService } from '../../../email/email.service';

type CheckDueParams = {
  userId: string;
  userEmail: string;
  clientId: string;
  clientName: string;
  crmEntityId: string;
};

type CheckCompletedParams = CheckDueParams & {
  overallStatus: string;
  riskRating?: string | null;
  reportUrl?: string | null;
};

type CheckOverdueParams = CheckDueParams & { daysPastDue: number };

@Injectable()
export class VerifimeNotificationService {
  private readonly logger = new Logger(VerifimeNotificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly email: EmailService,
  ) {}

  async notifyCheckDue(params: CheckDueParams): Promise<void> {
    const title = `Verification Due — ${params.clientName}`;
    const body = `A recurring verification check is due for ${params.clientName}. Please confirm to proceed.`;
    await this.pushNotification({
      event: 'verifime:check_due',
      title,
      body,
      clientId: params.clientId,
      userId: params.userId,
      meta: { crmEntityId: params.crmEntityId },
    });
    await this.sendEmail(params.userEmail, title, body);
  }

  async notifyConfirmationRequired(params: CheckDueParams): Promise<void> {
    const title = `Verification Confirmation Required — ${params.clientName}`;
    const body = `Please confirm the scheduled verification check for ${params.clientName}.`;
    await this.pushNotification({
      event: 'verifime:confirmation_required',
      title,
      body,
      clientId: params.clientId,
      userId: params.userId,
      meta: { crmEntityId: params.crmEntityId },
    });
    await this.sendEmail(params.userEmail, title, body);
  }

  async notifyCheckCompleted(params: CheckCompletedParams): Promise<void> {
    const title = `Verification Complete — ${params.clientName}`;
    const body = `Verification for ${params.clientName} is complete. Status: ${params.overallStatus}${params.riskRating ? `. Risk: ${params.riskRating}` : ''}.`;
    await this.pushNotification({
      event: 'verifime:check_completed',
      title,
      body,
      clientId: params.clientId,
      userId: params.userId,
      meta: {
        crmEntityId: params.crmEntityId,
        overallStatus: params.overallStatus,
        riskRating: params.riskRating,
        reportUrl: params.reportUrl,
      },
    });
    await this.sendEmail(params.userEmail, title, body);
  }

  async notifyCheckOverdue(params: CheckOverdueParams): Promise<void> {
    const title = `Verification Overdue (${params.daysPastDue} days) — ${params.clientName}`;
    const body = `The verification check for ${params.clientName} is ${params.daysPastDue} day(s) past due.`;
    await this.pushNotification({
      event: 'verifime:check_overdue',
      title,
      body,
      clientId: params.clientId,
      userId: params.userId,
      meta: { crmEntityId: params.crmEntityId, daysPastDue: params.daysPastDue },
    });
    await this.sendEmail(params.userEmail, title, body);
  }

  private async pushNotification(data: {
    event: string;
    title: string;
    body: string;
    clientId?: string | null;
    userId?: string | null;
    meta?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: {
          event: data.event,
          title: data.title,
          body: data.body,
          clientId: data.clientId ?? null,
          userId: data.userId ?? null,
          meta: (data.meta ?? {}) as object,
        },
      });
      await this.redis.publishWs({
        event: data.event,
        clientId: data.clientId,
        userId: data.userId,
        payload: { title: data.title, body: data.body, meta: data.meta ?? {} },
      });
    } catch (err) {
      this.logger.warn(`Failed to push notification: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async sendEmail(to: string, subject: string, body: string): Promise<void> {
    try {
      await this.email.sendNotificationEmail(to, subject, body);
    } catch (err) {
      this.logger.warn(`Failed to send email to ${to}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
