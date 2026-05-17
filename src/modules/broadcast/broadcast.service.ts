import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateBroadcastDto } from './dto/create-broadcast.dto';
import { BroadcastStatus } from '@prisma/client';

@Injectable()
export class BroadcastService {
  constructor(private readonly prisma: PrismaService) {}

  async create(clientId: string, userId: string, dto: CreateBroadcastDto) {
    const broadcast = await this.prisma.broadcast.create({
      data: {
        clientId,
        createdById: userId,
        subject: dto.subject,
        bodyHtml: dto.bodyHtml,
        bodyText: dto.bodyText,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        status: dto.scheduledAt ? BroadcastStatus.SCHEDULED : BroadcastStatus.DRAFT,
        recipients: {
          create: dto.recipients.map((r) => ({
            entityId: r.entityId ?? null,
            email: r.email,
            name: r.name ?? null,
          })),
        },
      },
      include: { recipients: true },
    });
    return broadcast;
  }

  async list(clientId: string) {
    return this.prisma.broadcast.findMany({
      where: { clientId },
      include: {
        recipients: { select: { id: true, email: true, name: true, status: true } },
        createdBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(clientId: string, id: string) {
    const broadcast = await this.prisma.broadcast.findFirst({
      where: { id, clientId },
      include: {
        recipients: true,
        createdBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    if (!broadcast) throw new NotFoundException('Broadcast not found');
    return broadcast;
  }

  async send(clientId: string, id: string) {
    const broadcast = await this.prisma.broadcast.findFirst({
      where: { id, clientId },
      include: { recipients: true },
    });
    if (!broadcast) throw new NotFoundException('Broadcast not found');
    if (broadcast.status === BroadcastStatus.SENT) {
      throw new ForbiddenException('Broadcast already sent');
    }

    await this.prisma.broadcast.update({
      where: { id },
      data: { status: BroadcastStatus.SENDING },
    });

    // Mark all recipients as sent (actual email sending via email-center service would be wired here)
    await this.prisma.broadcastRecipient.updateMany({
      where: { broadcastId: id },
      data: { status: 'SENT', sentAt: new Date() },
    });

    return this.prisma.broadcast.update({
      where: { id },
      data: { status: BroadcastStatus.SENT, sentAt: new Date() },
      include: { recipients: true },
    });
  }

  async cancel(clientId: string, id: string) {
    const broadcast = await this.prisma.broadcast.findFirst({ where: { id, clientId } });
    if (!broadcast) throw new NotFoundException('Broadcast not found');
    return this.prisma.broadcast.update({
      where: { id },
      data: { status: BroadcastStatus.CANCELLED },
    });
  }

  async remove(clientId: string, id: string) {
    const broadcast = await this.prisma.broadcast.findFirst({ where: { id, clientId } });
    if (!broadcast) throw new NotFoundException('Broadcast not found');
    await this.prisma.broadcast.delete({ where: { id } });
    return { deleted: true };
  }
}
