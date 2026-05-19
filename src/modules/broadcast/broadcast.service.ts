import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateBroadcastDto } from './dto/create-broadcast.dto';
import {
  BroadcastChannel,
  BroadcastStatus,
  BroadcastRecipientStatus,
  EmailAccountStatus,
  UserRole,
} from '@prisma/client';
import { EmailSyncService } from '../email-center/email-sync.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';

@Injectable()
export class BroadcastService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emailSync: EmailSyncService,
  ) {}

  private normalizeSubject(dto: CreateBroadcastDto, channel: BroadcastChannel) {
    const subject = dto.subject?.trim();
    if (channel === BroadcastChannel.EMAIL) {
      if (!subject) {
        throw new BadRequestException(
          'Subject is required for email broadcasts',
        );
      }
      return subject;
    }

    if (subject) return subject;
    const source =
      dto.bodyText?.trim() || dto.bodyHtml?.replace(/<[^>]+>/g, ' ').trim();
    if (!source) {
      throw new BadRequestException('Message body is required');
    }
    return source.slice(0, 80);
  }

  private async resolveEmailAccount(
    clientId: string,
    userId: string,
    dto: CreateBroadcastDto,
  ) {
    if (dto.channel === 'MESSAGE') return null;
    const accountId = dto.accountId?.trim();
    if (!accountId) {
      throw new BadRequestException(
        'Select which mailbox should send this broadcast',
      );
    }

    const account = await this.prisma.emailAccount.findFirst({
      where: {
        id: accountId,
        clientId,
        status: EmailAccountStatus.ACTIVE,
        OR: [
          { userId },
          { allowOrgSend: true },
          { sharedMailboxId: { not: null } },
        ],
      },
      select: {
        id: true,
      },
    });
    if (!account) {
      throw new BadRequestException(
        'Selected mailbox is not available for broadcast sending',
      );
    }
    return account;
  }

  async create(clientId: string, userId: string, dto: CreateBroadcastDto) {
    const channel =
      dto.channel === 'MESSAGE'
        ? BroadcastChannel.MESSAGE
        : BroadcastChannel.EMAIL;
    const emailAccount = await this.resolveEmailAccount(clientId, userId, dto);

    const broadcast = await this.prisma.broadcast.create({
      data: {
        clientId,
        createdById: userId,
        channel,
        emailAccountId: emailAccount?.id ?? null,
        subject: this.normalizeSubject(dto, channel),
        bodyHtml: dto.bodyHtml,
        bodyText: dto.bodyText,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        status: dto.scheduledAt
          ? BroadcastStatus.SCHEDULED
          : BroadcastStatus.DRAFT,
        recipients: {
          create: dto.recipients.map((r) => ({
            entityId: r.entityId ?? null,
            email: r.email,
            name: r.name ?? null,
          })),
        },
      },
      include: {
        recipients: true,
        emailAccount: {
          select: {
            id: true,
            emailAddress: true,
            displayName: true,
            provider: true,
          },
        },
      },
    });
    return broadcast;
  }

  async list(clientId: string) {
    return this.prisma.broadcast.findMany({
      where: { clientId },
      include: {
        recipients: {
          select: { id: true, email: true, name: true, status: true },
        },
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        emailAccount: {
          select: {
            id: true,
            emailAddress: true,
            displayName: true,
            provider: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(clientId: string, id: string) {
    const broadcast = await this.prisma.broadcast.findFirst({
      where: { id, clientId },
      include: {
        recipients: true,
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        emailAccount: {
          select: {
            id: true,
            emailAddress: true,
            displayName: true,
            provider: true,
          },
        },
      },
    });
    if (!broadcast) throw new NotFoundException('Broadcast not found');
    return broadcast;
  }

  async send(clientId: string, id: string) {
    const broadcast = await this.prisma.broadcast.findFirst({
      where: { id, clientId },
      include: {
        recipients: true,
        emailAccount: true,
      },
    });
    if (!broadcast) throw new NotFoundException('Broadcast not found');
    if (broadcast.status === BroadcastStatus.SENT) {
      throw new ForbiddenException('Broadcast already sent');
    }

    await this.prisma.broadcast.update({
      where: { id },
      data: { status: BroadcastStatus.SENDING },
    });

    if (broadcast.channel === BroadcastChannel.EMAIL) {
      if (!broadcast.emailAccountId) {
        throw new BadRequestException('Broadcast email account is missing');
      }

      const actor: AuthenticatedUser = {
        userId: broadcast.createdById,
        clientId,
        email: '',
        role: UserRole.USER,
      };

      let sentCount = 0;
      for (const recipient of broadcast.recipients) {
        try {
          await this.emailSync.sendEmail(actor, {
            accountId: broadcast.emailAccountId,
            to: [recipient.email],
            subject: broadcast.subject,
            ...(broadcast.bodyHtml?.trim()
              ? { bodyHtml: broadcast.bodyHtml }
              : {}),
            ...(broadcast.bodyText?.trim()
              ? { bodyText: broadcast.bodyText }
              : {}),
            ...(recipient.entityId ? { crmEntityId: recipient.entityId } : {}),
          });
          await this.prisma.broadcastRecipient.update({
            where: { id: recipient.id },
            data: {
              status: BroadcastRecipientStatus.SENT,
              sentAt: new Date(),
              errorMessage: null,
            },
          });
          sentCount += 1;
        } catch (error) {
          const errorMessage =
            error instanceof Error
              ? error.message
              : 'Failed to send broadcast email';
          await this.prisma.broadcastRecipient.update({
            where: { id: recipient.id },
            data: {
              status: BroadcastRecipientStatus.FAILED,
              errorMessage,
            },
          });
        }
      }

      const finalStatus =
        sentCount === broadcast.recipients.length
          ? BroadcastStatus.SENT
          : BroadcastStatus.FAILED;
      return this.prisma.broadcast.update({
        where: { id },
        data: {
          status: finalStatus,
          ...(sentCount > 0 ? { sentAt: new Date() } : {}),
        },
        include: {
          recipients: true,
          emailAccount: {
            select: {
              id: true,
              emailAddress: true,
              displayName: true,
              provider: true,
            },
          },
        },
      });
    }

    await this.prisma.broadcastRecipient.updateMany({
      where: { broadcastId: id },
      data: {
        status: BroadcastRecipientStatus.SENT,
        sentAt: new Date(),
        errorMessage: null,
      },
    });

    return this.prisma.broadcast.update({
      where: { id },
      data: { status: BroadcastStatus.SENT, sentAt: new Date() },
      include: {
        recipients: true,
        emailAccount: {
          select: {
            id: true,
            emailAddress: true,
            displayName: true,
            provider: true,
          },
        },
      },
    });
  }

  async cancel(clientId: string, id: string) {
    const broadcast = await this.prisma.broadcast.findFirst({
      where: { id, clientId },
    });
    if (!broadcast) throw new NotFoundException('Broadcast not found');
    return this.prisma.broadcast.update({
      where: { id },
      data: { status: BroadcastStatus.CANCELLED },
    });
  }

  async remove(clientId: string, id: string) {
    const broadcast = await this.prisma.broadcast.findFirst({
      where: { id, clientId },
    });
    if (!broadcast) throw new NotFoundException('Broadcast not found');
    await this.prisma.broadcast.delete({ where: { id } });
    return { deleted: true };
  }
}
