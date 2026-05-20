import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CrmActivityTypeV2, Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { WorkflowAutomationService } from '../workflow-automation/workflow-automation.service';
import { CreateActivityDto } from './dto/create-activity.dto';
import { UpdateActivityDto } from './dto/update-activity.dto';

@Injectable()
export class CrmActivitiesV2Service {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowAutomation: WorkflowAutomationService,
  ) {}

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
    const row = await this.prisma.crmActivityV2.create({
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
        metadata:
          dto.metadata != null
            ? (dto.metadata as Prisma.InputJsonValue)
            : undefined,
        createdById: actor.userId,
      },
    });
    void this.workflowAutomation.handleCrmActivityCreated(actor, {
      id: row.id,
      type: row.type,
      title: row.title,
      entityId: row.entityId,
      description: row.description,
    });
    return row;
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateActivityDto) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmActivityV2.findFirst({
      where: { id, clientId },
    });
    if (!existing) throw new NotFoundException('Activity not found');
    return this.prisma.crmActivityV2.update({
      where: { id },
      data: {
        ...(dto.status != null ? { status: dto.status } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.subject !== undefined ? { subject: dto.subject.trim() } : {}),
        ...(dto.body !== undefined ? { body: dto.body.trim() } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() } : {}),
        ...(dto.content !== undefined ? { content: dto.content.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description.trim() }
          : {}),
        ...(dto.dueDate !== undefined
          ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null }
          : {}),
        ...(dto.happenedAt !== undefined
          ? { happenedAt: dto.happenedAt ? new Date(dto.happenedAt) : undefined }
          : {}),
        ...(dto.meetingDate !== undefined
          ? { meetingDate: dto.meetingDate ? new Date(dto.meetingDate) : null }
          : {}),
        ...(dto.metadata !== undefined
          ? { metadata: dto.metadata as Prisma.InputJsonValue }
          : {}),
      },
    });
  }

  async remove(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmActivityV2.findFirst({
      where: { id, clientId },
    });
    if (!existing) throw new NotFoundException('Activity not found');
    await this.prisma.crmActivityV2.delete({ where: { id } });
  }

  async findOne(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const item = await this.prisma.crmActivityV2.findFirst({
      where: { id, clientId },
      include: {
        contact: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    });
    if (!item) throw new NotFoundException('Activity not found');
    return item;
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
