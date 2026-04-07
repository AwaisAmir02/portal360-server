import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateTaskTemplateDto } from './dto/create-task-template.dto';
import { UpdateTaskTemplateDto } from './dto/update-task-template.dto';

@Injectable()
export class TaskTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId)
      throw new ForbiddenException('Client scope is required');
    return actor.clientId;
  }

  async list(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.taskTemplate.findMany({
      where: { clientId },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        name: true,
        title: true,
        description: true,
        checklistTemplateId: true,
        createdAt: true,
        updatedAt: true,
      },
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
    return this.prisma.taskTemplate.create({
      data: {
        clientId,
        name: dto.name.trim(),
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        checklistTemplateId,
        createdBy: actor.userId,
      },
      select: {
        id: true,
        name: true,
        title: true,
        description: true,
        checklistTemplateId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateTaskTemplateDto) {
    const clientId = this.requireClient(actor);
    const row = await this.prisma.taskTemplate.findFirst({ where: { id, clientId } });
    if (!row) throw new NotFoundException('Task template not found');

    let checklistTemplateId: string | null | undefined = undefined;
    if (dto.checklistTemplateId !== undefined) {
      const t = dto.checklistTemplateId.trim();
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

    return this.prisma.taskTemplate.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description.trim() || null }
          : {}),
        ...(checklistTemplateId !== undefined
          ? { checklistTemplateId }
          : {}),
      },
      select: {
        id: true,
        name: true,
        title: true,
        description: true,
        checklistTemplateId: true,
        createdAt: true,
        updatedAt: true,
      },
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
