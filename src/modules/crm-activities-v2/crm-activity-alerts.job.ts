import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CrmActivityStatusV2, CrmActivityTypeV2, Prisma } from '@prisma/client';
import { EmailService } from '../../email/email.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';

type ActivityMeta = Record<string, unknown>;

function asMeta(value: Prisma.JsonValue | null | undefined): ActivityMeta {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as ActivityMeta) }
    : {};
}

@Injectable()
export class CrmActivityAlertsJob {
  private readonly logger = new Logger(CrmActivityAlertsJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly email: EmailService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async dispatchDueAlerts(): Promise<void> {
    const now = new Date();
    await Promise.all([
      this.dispatchReminderAlerts(now),
      this.dispatchMeetingAlerts(now),
    ]);
  }

  private async dispatchReminderAlerts(now: Date): Promise<void> {
    const rows = await this.prisma.crmActivityV2.findMany({
      where: {
        type: CrmActivityTypeV2.TASK,
        status: CrmActivityStatusV2.OPEN,
        dueDate: { not: null, lte: now },
      },
      select: {
        id: true,
        clientId: true,
        entityId: true,
        title: true,
        dueDate: true,
        metadata: true,
        createdById: true,
        entity: { select: { entityName: true } },
        createdBy: { select: { id: true, email: true, fullName: true } },
      },
      take: 100,
      orderBy: { dueDate: 'asc' },
    });

    for (const row of rows) {
      const meta = asMeta(row.metadata);
      if (meta.source !== 'communication_center' || meta.kind !== 'reminder') {
        continue;
      }
      if (typeof meta.alertSentAt === 'string' && meta.alertSentAt.trim()) {
        continue;
      }

      const title = `Reminder Due — ${row.title}`;
      const body = row.entity?.entityName
        ? `${row.title} is due for ${row.entity.entityName}.`
        : `${row.title} is due now.`;

      await this.prisma.notification.create({
        data: {
          clientId: row.clientId,
          userId: row.createdById,
          event: 'reminder.triggered',
          type: 'reminder',
          title,
          body,
          meta: {
            entityId: row.entityId,
            activityId: row.id,
            dueDate: row.dueDate?.toISOString() ?? null,
          },
        },
      });

      await this.redis.publishWs({
        event: 'notification',
        clientId: row.clientId,
        userId: row.createdById,
        payload: {
          title,
          body,
          event: 'reminder.triggered',
          type: 'reminder',
          meta: {
            entityId: row.entityId,
            activityId: row.id,
            dueDate: row.dueDate?.toISOString() ?? null,
          },
        },
      });

      if (row.createdBy?.email) {
        await this.email.sendNotificationEmail(row.createdBy.email, title, body);
      }

      await this.prisma.crmActivityV2.update({
        where: { id: row.id },
        data: {
          metadata: {
            ...meta,
            alertSentAt: now.toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
    }
  }

  private async dispatchMeetingAlerts(now: Date): Promise<void> {
    const upcomingWindow = new Date(now.getTime() + 15 * 60_000);
    const lookbackWindow = new Date(now.getTime() - 15 * 60_000);

    const rows = await this.prisma.crmActivityV2.findMany({
      where: {
        type: CrmActivityTypeV2.MEETING,
        meetingDate: { not: null, gte: lookbackWindow, lte: upcomingWindow },
      },
      select: {
        id: true,
        clientId: true,
        entityId: true,
        title: true,
        meetingDate: true,
        metadata: true,
        createdById: true,
        entity: { select: { entityName: true } },
        createdBy: { select: { id: true, email: true, fullName: true } },
      },
      take: 100,
      orderBy: { meetingDate: 'asc' },
    });

    for (const row of rows) {
      const meta = asMeta(row.metadata);
      if (meta.source !== 'communication_center' || meta.kind !== 'meeting') {
        continue;
      }
      if (typeof meta.upcomingAlertSentAt === 'string' && meta.upcomingAlertSentAt.trim()) {
        continue;
      }

      const meetingAt = row.meetingDate?.toISOString() ?? '';
      const title = `Upcoming Meeting — ${row.title}`;
      const body = row.entity?.entityName
        ? `${row.title} with ${row.entity.entityName} is starting soon.`
        : `${row.title} is starting soon.`;

      await this.prisma.notification.create({
        data: {
          clientId: row.clientId,
          userId: row.createdById,
          event: 'meeting.upcoming',
          type: 'meeting',
          title,
          body,
          meta: {
            entityId: row.entityId,
            activityId: row.id,
            meetingDate: meetingAt,
          },
        },
      });

      await this.redis.publishWs({
        event: 'notification',
        clientId: row.clientId,
        userId: row.createdById,
        payload: {
          title,
          body,
          event: 'meeting.upcoming',
          type: 'meeting',
          meta: {
            entityId: row.entityId,
            activityId: row.id,
            meetingDate: meetingAt,
          },
        },
      });

      if (row.createdBy?.email) {
        await this.email.sendNotificationEmail(row.createdBy.email, title, body);
      }

      await this.prisma.crmActivityV2.update({
        where: { id: row.id },
        data: {
          metadata: {
            ...meta,
            upcomingAlertSentAt: now.toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
    }

    if (rows.length > 0) {
      this.logger.log({
        msg: 'crm_activity_alerts_checked',
        remindersWindowEnd: upcomingWindow.toISOString(),
        candidates: rows.length,
      });
    }
  }
}
