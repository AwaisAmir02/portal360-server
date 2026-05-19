import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CrmActivityStatusV2, CrmActivityTypeV2, Prisma, UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { EmailSyncService } from './email-sync.service';

@Injectable()
export class EmailScheduledDispatchJob {
  private readonly logger = new Logger(EmailScheduledDispatchJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly emailSync: EmailSyncService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async dispatchDue(): Promise<void> {
    const now = new Date();
    const activities = await this.prisma.crmActivityV2.findMany({
      where: {
        type: CrmActivityTypeV2.EMAIL_LOG,
        dueDate: { not: null, lte: now },
      },
      select: {
        id: true,
        clientId: true,
        createdById: true,
        metadata: true,
      },
      take: 100,
      orderBy: { dueDate: 'asc' },
    });

    for (const activity of activities) {
      const meta =
        activity.metadata &&
        typeof activity.metadata === 'object' &&
        !Array.isArray(activity.metadata)
          ? (activity.metadata as Record<string, unknown>)
          : {};
      if (meta.source !== 'communication_center' || meta.kind !== 'scheduled_email') {
        continue;
      }
      if (meta.dispatchStatus !== 'queued') {
        continue;
      }

      const payload =
        meta.scheduledPayload &&
        typeof meta.scheduledPayload === 'object' &&
        !Array.isArray(meta.scheduledPayload)
          ? (meta.scheduledPayload as Record<string, unknown>)
          : null;
      if (!payload) {
        await this.patchActivity(activity.id, meta, {
          dispatchStatus: 'failed',
          lastError: 'Missing scheduled payload',
        });
        continue;
      }

      const creator = await this.prisma.user.findUnique({
        where: { id: activity.createdById },
        select: { email: true },
      });
      if (!creator?.email) {
        await this.patchActivity(activity.id, meta, {
          dispatchStatus: 'failed',
          lastError: 'Creator email not found',
        });
        continue;
      }

      const actor: AuthenticatedUser = {
        userId: activity.createdById,
        email: creator.email,
        clientId: activity.clientId,
        role: UserRole.USER,
      };

      try {
        await this.emailSync.sendEmail(actor, {
          accountId: String(payload.accountId ?? ''),
          to: Array.isArray(payload.to)
            ? payload.to.filter((value): value is string => typeof value === 'string')
            : [],
          cc: Array.isArray(payload.cc)
            ? payload.cc.filter((value): value is string => typeof value === 'string')
            : [],
          bcc: Array.isArray(payload.bcc)
            ? payload.bcc.filter((value): value is string => typeof value === 'string')
            : [],
          subject: String(payload.subject ?? ''),
          bodyHtml:
            typeof payload.bodyHtml === 'string' ? payload.bodyHtml : undefined,
          bodyText:
            typeof payload.bodyText === 'string' ? payload.bodyText : undefined,
          replyToMessageId:
            typeof payload.replyToMessageId === 'string'
              ? payload.replyToMessageId
              : undefined,
          signatureId:
            typeof payload.signatureId === 'string' ? payload.signatureId : undefined,
          attachmentUrls: Array.isArray(payload.attachmentUrls)
            ? payload.attachmentUrls.filter(
                (value): value is string => typeof value === 'string',
              )
            : [],
          attachmentFiles: Array.isArray(payload.attachmentFiles)
            ? payload.attachmentFiles.filter(
                (value): value is { name: string; contentType?: string; contentBase64: string } =>
                  Boolean(
                    value &&
                      typeof value === 'object' &&
                      typeof (value as Record<string, unknown>).name === 'string' &&
                      typeof (value as Record<string, unknown>).contentBase64 === 'string',
                  ),
              )
            : [],
        });

        await this.prisma.crmActivityV2.update({
          where: { id: activity.id },
          data: {
            status: CrmActivityStatusV2.COMPLETED,
            metadata: {
              ...meta,
              dispatchStatus: 'sent',
              sentAt: new Date().toISOString(),
            } as Prisma.InputJsonValue,
          },
        });
        await this.prisma.notification.create({
          data: {
            clientId: activity.clientId,
            userId: activity.createdById,
            event: 'scheduled_email.sent',
            type: 'email',
            title: 'Scheduled email sent',
            body: 'A queued email was sent successfully.',
            meta: { activityId: activity.id },
          },
        });
        await this.redis.publishWs({
          event: 'notification',
          clientId: activity.clientId,
          userId: activity.createdById,
          payload: {
            title: 'Scheduled email sent',
            body: 'A queued email was sent successfully.',
            event: 'scheduled_email.sent',
            type: 'email',
            meta: { activityId: activity.id },
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn({
          msg: 'scheduled_email_send_failed',
          activityId: activity.id,
          error: message,
        });
        await this.prisma.notification.create({
          data: {
            clientId: activity.clientId,
            userId: activity.createdById,
            event: 'scheduled_email.failed',
            type: 'email',
            title: 'Scheduled email failed',
            body: 'A queued email could not be sent.',
            meta: { activityId: activity.id, error: message },
          },
        });
        await this.redis.publishWs({
          event: 'notification',
          clientId: activity.clientId,
          userId: activity.createdById,
          payload: {
            title: 'Scheduled email failed',
            body: 'A queued email could not be sent.',
            event: 'scheduled_email.failed',
            type: 'email',
            meta: { activityId: activity.id, error: message },
          },
        });
        await this.patchActivity(activity.id, meta, {
          dispatchStatus: 'failed',
          failedAt: new Date().toISOString(),
          lastError: message,
        });
      }
    }
  }

  private async patchActivity(
    activityId: string,
    previous: Record<string, unknown>,
    patch: Record<string, unknown>,
  ) {
    await this.prisma.crmActivityV2.update({
      where: { id: activityId },
      data: {
        metadata: {
          ...previous,
          ...patch,
        } as Prisma.InputJsonValue,
      },
    });
  }
}
