import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../prisma/prisma.service';
import type { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';

@Injectable()
export class NotificationsInboxService {
  constructor(private readonly prisma: PrismaService) {}

  /** Rows visible to this user (matches WebSocket room targeting). */
  visibleWhere(actor: AuthenticatedUser): Prisma.NotificationWhereInput {
    if (!actor.clientId) {
      return { userId: actor.userId };
    }
    return {
      OR: [
        { userId: actor.userId },
        { userId: null, clientId: actor.clientId },
      ],
    };
  }

  async list(actor: AuthenticatedUser, query?: ListNotificationsQueryDto) {
    const limit = Math.min(100, Math.max(1, query?.limit ?? 40));
    const where = this.visibleWhere(actor);
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      this.prisma.notification.count({
        where: { ...where, readAt: null },
      }),
    ]);
    return { items, unread };
  }

  async markRead(actor: AuthenticatedUser, id: string) {
    const row = await this.prisma.notification.findFirst({
      where: { AND: [{ id }, this.visibleWhere(actor)] },
    });
    if (!row) throw new NotFoundException('Notification not found');
    await this.prisma.notification.update({
      where: { id },
      data: { readAt: new Date() },
    });
    return { ok: true as const };
  }

  async markAllRead(actor: AuthenticatedUser) {
    const where = this.visibleWhere(actor);
    const result = await this.prisma.notification.updateMany({
      where: { ...where, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }
}
