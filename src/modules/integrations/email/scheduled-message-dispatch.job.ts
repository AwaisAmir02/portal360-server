import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CrmActivityTypeV2, UserRole } from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { isQueuesDisabled } from '../../../config/runtime-flags';
import { PrismaService } from '../../../prisma/prisma.service';
import { EmailSendService } from './email-send.service';

type ScheduledMeta = {
  source?: string;
  kind?: string;
  dispatchStatus?: string;
  mailProvider?: string;
  emailSubject?: string;
};

@Injectable()
export class ScheduledMessageDispatchJob {
  private readonly logger = new Logger(ScheduledMessageDispatchJob.name);
  private readonly disabled = isQueuesDisabled();

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailSend: EmailSendService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async dispatchDue(): Promise<void> {
    if (this.disabled) {
      return;
    }
    const now = new Date();
    const activities = await this.prisma.crmActivityV2.findMany({
      where: {
        type: CrmActivityTypeV2.EMAIL_LOG,
        dueDate: { not: null, lte: now },
      },
      take: 80,
      orderBy: { dueDate: 'asc' },
    });

    for (const a of activities) {
      const raw = a.metadata;
      const meta = (raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as ScheduledMeta)
        : {}) as ScheduledMeta;
      if (meta.source !== 'communication_center' || meta.kind !== 'scheduled_message') {
        continue;
      }
      if (meta.dispatchStatus === 'sent') continue;

      const recipient = (a.subject ?? '').trim();
      const bodyText = (a.body ?? '').trim();
      if (!recipient || !bodyText) {
        await this.patchMeta(a.id, raw, {
          ...meta,
          dispatchStatus: 'failed',
          lastError: 'Missing recipient or body',
          failedAt: new Date().toISOString(),
        });
        continue;
      }

      const client = await this.prisma.client.findUnique({
        where: { id: a.clientId },
        select: { ownerId: true, name: true },
      });
      if (!client) continue;

      const owner = await this.prisma.user.findUnique({
        where: { id: client.ownerId },
        select: { id: true, email: true },
      });
      if (!owner?.email) continue;

      const actor: AuthenticatedUser = {
        userId: owner.id,
        email: owner.email,
        clientId: a.clientId,
        role: UserRole.USER,
      };

      const subject =
        typeof meta.emailSubject === 'string' && meta.emailSubject.trim()
          ? meta.emailSubject.trim()
          : `Scheduled message — ${client.name ?? 'Client'}`;

      const preferred =
        meta.mailProvider === 'OUTLOOK' || meta.mailProvider === 'GMAIL'
          ? meta.mailProvider
          : null;

      const order: Array<'GMAIL' | 'OUTLOOK'> = preferred
        ? [preferred]
        : ['GMAIL', 'OUTLOOK'];

      let lastErr: string | null = null;
      let sent = false;
      let usedProvider: 'GMAIL' | 'OUTLOOK' | null = null;

      for (const provider of order) {
        try {
          await this.emailSend.send(actor, {
            provider,
            to: recipient,
            subject,
            bodyText,
          });
          sent = true;
          usedProvider = provider;
          break;
        } catch (e) {
          lastErr = e instanceof Error ? e.message : String(e);
          this.logger.warn({
            msg: 'scheduled_message_send_failed',
            activityId: a.id,
            provider,
            err: lastErr,
          });
        }
      }

      if (sent && usedProvider) {
        await this.patchMeta(a.id, raw, {
          ...meta,
          dispatchStatus: 'sent',
          sentAt: new Date().toISOString(),
          dispatchedProvider: usedProvider,
        });
      } else {
        await this.patchMeta(a.id, raw, {
          ...meta,
          dispatchStatus: 'failed',
          lastError: lastErr ?? 'No connected Gmail or Outlook mailbox',
          failedAt: new Date().toISOString(),
        });
      }
    }
  }

  private async patchMeta(
    id: string,
    previous: Prisma.JsonValue | null,
    next: Record<string, unknown>,
  ) {
    await this.prisma.crmActivityV2.update({
      where: { id },
      data: {
        metadata: {
          ...(previous && typeof previous === 'object' && !Array.isArray(previous)
            ? (previous as Record<string, unknown>)
            : {}),
          ...next,
        } as Prisma.InputJsonValue,
      },
    });
  }
}
