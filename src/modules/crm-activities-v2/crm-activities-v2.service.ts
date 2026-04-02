import { ForbiddenException, Injectable } from '@nestjs/common';
import { CrmActivityTypeV2 } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateActivityDto } from './dto/create-activity.dto';

@Injectable()
export class CrmActivitiesV2Service {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client tenant required');
    return actor.clientId;
  }

  async create(actor: AuthenticatedUser, dto: CreateActivityDto) {
    const clientId = this.requireClient(actor);
    const resolvedTitle =
      dto.title?.trim() ||
      (dto.type === CrmActivityTypeV2.NOTE
        ? 'Note'
        : dto.type === CrmActivityTypeV2.EMAIL_LOG
          ? dto.subject?.trim() || 'Email'
          : dto.type === CrmActivityTypeV2.MEETING
            ? 'Meeting'
            : 'Task');
    return this.prisma.crmActivityV2.create({
      data: {
        clientId,
        entityId: dto.entityId,
        contactId: dto.contactId,
        type: dto.type,
        title: resolvedTitle,
        description: dto.description?.trim(),
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        notes: dto.notes?.trim(),
        meetingDate: dto.meetingDate ? new Date(dto.meetingDate) : undefined,
        subject: dto.subject?.trim(),
        body: dto.body?.trim(),
        content: dto.content?.trim(),
        status: dto.status,
        happenedAt: dto.happenedAt ? new Date(dto.happenedAt) : undefined,
        createdById: actor.userId,
      },
    });
  }

  async timeline(actor: AuthenticatedUser, entityId: string) {
    const clientId = this.requireClient(actor);
    return this.prisma.crmActivityV2.findMany({
      where: { clientId, entityId },
      include: {
        contact: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
      orderBy: { happenedAt: 'desc' },
    });
  }
}
