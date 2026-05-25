import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateTaskTemplateDto } from './dto/create-task-template.dto';
import { UpdateTaskTemplateDto } from './dto/update-task-template.dto';

const TEMPLATE_SELECT = {
  id: true,
  name: true,
  title: true,
  description: true,
  priority: true,
  billingMode: true,
  billingRate: true,
  checklistTemplateId: true,
  createdAt: true,
  updatedAt: true,
  assignees: {
    select: {
      userId: true,
      user: { select: { id: true, firstName: true, lastName: true, email: true } },
    },
  },
  subtasks: {
    orderBy: { orderIndex: 'asc' as const },
    select: { id: true, title: true, priority: true, orderIndex: true },
  },
} as const;

@Injectable()
export class TaskTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId)
      throw new ForbiddenException('Client scope is required');
    return actor.clientId;
  }

  private async validateAssignees(
    assigneeIds: string[],
    clientId: string,
  ): Promise<void> {
    if (!assigneeIds.length) return;
    const found = await this.prisma.user.count({
      where: { id: { in: assigneeIds }, clientId },
    });
    if (found !== assigneeIds.length) {
      throw new BadRequestException(
        'One or more assigneeIds are invalid or do not belong to this workspace',
      );
    }
  }

  async list(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.taskTemplate.findMany({
      where: { clientId },
      orderBy: { updatedAt: 'desc' },
      select: TEMPLATE_SELECT,
    });
  }

  async create(actor: AuthenticatedUser, dto: CreateTaskTemplateDto) {
    const clientId = this.requireClient(actor);

    let checklistTemplateId: string | null = null;
    if (dto.checklistTemplateId?.trim()) {
      const ct = await this.prisma.checklistTemplate.findFirst({
        where: { id: dto.checklistTemplateId.trim(), clientId },
      });
      if (!ct) throw new NotFoundException('Checklist template not found');
      checklistTemplateId = ct.id;
    }

    const assigneeIds = dto.assigneeIds ?? [];
    await this.validateAssignees(assigneeIds, clientId);

    return this.prisma.$transaction(async (tx) => {
      const template = await tx.taskTemplate.create({
        data: {
          clientId,
          name: dto.name.trim(),
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          priority: dto.priority ?? 'MEDIUM',
          billingMode: dto.billingMode ?? 'time',
          billingRate: dto.billingRate != null ? dto.billingRate : null,
          checklistTemplateId,
          createdBy: actor.userId,
          assignees: assigneeIds.length
            ? { create: assigneeIds.map((userId) => ({ userId })) }
            : undefined,
          subtasks: dto.subtasks?.length
            ? {
                create: dto.subtasks.map((s, i) => ({
                  title: s.title?.trim() || 'Untitled Subtask',
                  priority: s.priority ?? 'MEDIUM',
                  orderIndex: s.orderIndex ?? i,
                })),
              }
            : undefined,
        },
        select: TEMPLATE_SELECT,
      });
      return template;
    });
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateTaskTemplateDto) {
    const clientId = this.requireClient(actor);
    const row = await this.prisma.taskTemplate.findFirst({ where: { id, clientId } });
    if (!row) throw new NotFoundException('Task template not found');

    let checklistTemplateId: string | null | undefined = undefined;
    if (dto.checklistTemplateId !== undefined) {
      const t = dto.checklistTemplateId?.trim();
      if (!t) {
        checklistTemplateId = null;
      } else {
        const ct = await this.prisma.checklistTemplate.findFirst({
          where: { id: t, clientId },
        });
        if (!ct) throw new NotFoundException('Checklist template not found');
        checklistTemplateId = ct.id;
      }
    }

    if (dto.assigneeIds) {
      await this.validateAssignees(dto.assigneeIds, clientId);
    }

    return this.prisma.$transaction(async (tx) => {
      // Replace assignees if provided
      if (dto.assigneeIds !== undefined) {
        await tx.taskTemplateAssignee.deleteMany({ where: { templateId: id } });
        if (dto.assigneeIds.length) {
          await tx.taskTemplateAssignee.createMany({
            data: dto.assigneeIds.map((userId) => ({ templateId: id, userId })),
          });
        }
      }

      // Replace subtasks if provided
      if (dto.subtasks !== undefined) {
        await tx.taskTemplateSubtask.deleteMany({ where: { templateId: id } });
        if (dto.subtasks.length) {
          await tx.taskTemplateSubtask.createMany({
            data: dto.subtasks.map((s, i) => ({
              templateId: id,
              title: s.title?.trim() || 'Untitled Subtask',
              priority: s.priority ?? 'MEDIUM',
              orderIndex: s.orderIndex ?? i,
            })),
          });
        }
      }

      return tx.taskTemplate.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name?.trim() } : {}),
          ...(dto.title !== undefined ? { title: dto.title?.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.billingMode !== undefined ? { billingMode: dto.billingMode } : {}),
          ...(dto.billingRate !== undefined
            ? { billingRate: dto.billingRate != null ? dto.billingRate : null }
            : {}),
          ...(checklistTemplateId !== undefined ? { checklistTemplateId } : {}),
        },
        select: TEMPLATE_SELECT,
      });
    });
  }

  async remove(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const row = await this.prisma.taskTemplate.findFirst({ where: { id, clientId } });
    if (!row) throw new NotFoundException('Task template not found');
    await this.prisma.taskTemplate.delete({ where: { id } });
    return { ok: true as const };
  }
}
