import { Injectable, NotFoundException, ForbiddenException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateTaskStatusDto, UpdateTaskStatusDto, ReorderTaskStatusesDto } from './dto/task-status.dto';

const DEFAULT_STATUSES = [
  { name: 'Pending', color: '#94a3b8', isDefault: true, isSystem: false, awaitingClientApproval: false, awaitingInternalApproval: false, order: 0 },
  { name: 'Not Started', color: '#cbd5e1', isDefault: true, isSystem: false, awaitingClientApproval: false, awaitingInternalApproval: false, order: 1 },
  { name: 'In Progress', color: '#f97316', isDefault: true, isSystem: false, awaitingClientApproval: false, awaitingInternalApproval: false, order: 2 },
  { name: 'Under Review', color: '#6366f1', isDefault: true, isSystem: false, awaitingClientApproval: false, awaitingInternalApproval: false, order: 3 },
  { name: 'Awaiting Client Approval', color: '#a855f7', isDefault: true, isSystem: true, awaitingClientApproval: true, awaitingInternalApproval: false, order: 4 },
  { name: 'Awaiting Internal Approval', color: '#8b5cf6', isDefault: true, isSystem: true, awaitingClientApproval: false, awaitingInternalApproval: true, order: 5 },
  { name: 'Done', color: '#3b82f6', isDefault: true, isSystem: false, awaitingClientApproval: false, awaitingInternalApproval: false, order: 6 },
  { name: 'On Hold', color: '#eab308', isDefault: false, isSystem: false, awaitingClientApproval: false, awaitingInternalApproval: false, order: 7 },
  { name: 'Invoiced', color: '#14b8a6', isDefault: false, isSystem: false, awaitingClientApproval: false, awaitingInternalApproval: false, order: 8 },
  { name: 'Cancelled', color: '#ef4444', isDefault: false, isSystem: false, awaitingClientApproval: false, awaitingInternalApproval: false, order: 9 },
];

@Injectable()
export class TaskStatusesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireStaff(actor: AuthenticatedUser) {
    if (actor.role === 'CLIENT') throw new ForbiddenException('Staff only');
    return actor.clientId!;
  }

  async list(actor: AuthenticatedUser) {
    const clientId = this.requireStaff(actor);
    return this.prisma.customTaskStatus.findMany({
      where: { clientId },
      orderBy: { order: 'asc' },
    });
  }

  async seed(actor: AuthenticatedUser) {
    const clientId = this.requireStaff(actor);
    const existing = await this.prisma.customTaskStatus.findMany({ where: { clientId } });
    if (existing.length > 0) return existing;
    await this.prisma.customTaskStatus.createMany({
      data: DEFAULT_STATUSES.map((s) => ({ ...s, clientId })),
      skipDuplicates: true,
    });
    return this.prisma.customTaskStatus.findMany({ where: { clientId }, orderBy: { order: 'asc' } });
  }

  async create(actor: AuthenticatedUser, dto: CreateTaskStatusDto) {
    const clientId = this.requireStaff(actor);
    const count = await this.prisma.customTaskStatus.count({ where: { clientId } });
    const existing = await this.prisma.customTaskStatus.findFirst({
      where: { clientId, name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (existing) throw new ConflictException('A status with this name already exists');
    return this.prisma.customTaskStatus.create({
      data: {
        clientId,
        name: dto.name,
        color: dto.color ?? '#6366F1',
        awaitingClientApproval: dto.awaitingClientApproval ?? false,
        awaitingInternalApproval: dto.awaitingInternalApproval ?? false,
        order: dto.order ?? count,
      },
    });
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateTaskStatusDto) {
    const clientId = this.requireStaff(actor);
    const status = await this.prisma.customTaskStatus.findFirst({ where: { id, clientId } });
    if (!status) throw new NotFoundException('Status not found');
    if (dto.name && dto.name !== status.name) {
      const dup = await this.prisma.customTaskStatus.findFirst({
        where: { clientId, name: { equals: dto.name, mode: 'insensitive' }, id: { not: id } },
      });
      if (dup) throw new ConflictException('A status with this name already exists');
    }
    return this.prisma.customTaskStatus.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.color !== undefined && { color: dto.color }),
        ...(dto.awaitingClientApproval !== undefined && { awaitingClientApproval: dto.awaitingClientApproval }),
        ...(dto.awaitingInternalApproval !== undefined && { awaitingInternalApproval: dto.awaitingInternalApproval }),
        ...(dto.order !== undefined && { order: dto.order }),
      },
    });
  }

  async remove(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireStaff(actor);
    const status = await this.prisma.customTaskStatus.findFirst({ where: { id, clientId } });
    if (!status) throw new NotFoundException('Status not found');
    // Unlink tasks before deleting
    await this.prisma.task.updateMany({ where: { customStatusId: id }, data: { customStatusId: null } });
    await this.prisma.customTaskStatus.delete({ where: { id } });
    return { ok: true };
  }

  async reorder(actor: AuthenticatedUser, dto: ReorderTaskStatusesDto) {
    const clientId = this.requireStaff(actor);
    await Promise.all(
      dto.ids.map((id, index) =>
        this.prisma.customTaskStatus.updateMany({
          where: { id, clientId },
          data: { order: index },
        }),
      ),
    );
    return this.prisma.customTaskStatus.findMany({ where: { clientId }, orderBy: { order: 'asc' } });
  }
}
