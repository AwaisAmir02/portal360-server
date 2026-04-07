import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateChecklistTemplateDto } from './dto/create-checklist-template.dto';
import { UpdateChecklistTemplateDto } from './dto/update-checklist-template.dto';

function normalizeItems(raw: string[]): string[] {
  return [...new Set(raw.map((s) => s.trim()).filter(Boolean))];
}

@Injectable()
export class ChecklistTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId)
      throw new ForbiddenException('Client scope is required');
    return actor.clientId;
  }

  async list(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.checklistTemplate.findMany({
      where: { clientId },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        name: true,
        items: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async create(actor: AuthenticatedUser, dto: CreateChecklistTemplateDto) {
    const clientId = this.requireClient(actor);
    const items = normalizeItems(dto.items);
    return this.prisma.checklistTemplate.create({
      data: {
        clientId,
        name: dto.name.trim(),
        items: items as unknown as Prisma.InputJsonValue,
        createdBy: actor.userId,
      },
      select: {
        id: true,
        name: true,
        items: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateChecklistTemplateDto,
  ) {
    const clientId = this.requireClient(actor);
    const row = await this.prisma.checklistTemplate.findFirst({
      where: { id, clientId },
    });
    if (!row) throw new NotFoundException('Template not found');

    const data: Prisma.ChecklistTemplateUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.items !== undefined) {
      data.items = normalizeItems(dto.items) as unknown as Prisma.InputJsonValue;
    }

    return this.prisma.checklistTemplate.update({
      where: { id },
      data,
      select: {
        id: true,
        name: true,
        items: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async remove(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const row = await this.prisma.checklistTemplate.findFirst({
      where: { id, clientId },
    });
    if (!row) throw new NotFoundException('Template not found');
    await this.prisma.checklistTemplate.delete({ where: { id } });
    return { ok: true as const };
  }
}
