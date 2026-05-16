import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TenantMemberKind, UserRole } from '@prisma/client';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { resolveTenantMemberKind } from '../../common/utils/tenant-member-policy.util';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateWorksheetDto } from './dto/create-worksheet.dto';
import { UpdateWorksheetDto } from './dto/update-worksheet.dto';

@Injectable()
export class WorksheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId)
      throw new ForbiddenException('Client scope is required');
    return actor.clientId;
  }

  async create(actor: AuthenticatedUser, dto: CreateWorksheetDto) {
    const clientId = this.requireClient(actor);
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can create worksheets');
    }
    await this.planLimits.assertCanCreateWorksheet(clientId);
    return this.prisma.worksheet.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim(),
        clientId,
        createdBy: actor.userId,
        isDeleted: false,
      },
    });
  }

  async list(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    if (actor.role === UserRole.CLIENT) {
      const kind = await resolveTenantMemberKind(actor, this.prisma);
      if (kind === TenantMemberKind.CLIENT_PORTAL) {
        const email = actor.email.trim().toLowerCase();
        const contact = await this.prisma.crmContactV2.findFirst({
          where: {
            clientId,
            hasPortalAccess: true,
            email: { equals: email, mode: 'insensitive' },
          },
          include: { entity: { select: { entityName: true } } },
        });
        if (!contact?.entity?.entityName) {
          return [];
        }
        const prefix = `${contact.entity.entityName} / `;
        return this.prisma.worksheet.findMany({
          where: {
            clientId,
            isDeleted: false,
            name: { startsWith: prefix },
          },
          orderBy: { createdAt: 'desc' },
        });
      }
      return this.prisma.worksheet.findMany({
        where: {
          clientId,
          isDeleted: false,
          tasks: { some: { assignedTo: actor.userId, isDeleted: false } },
        },
        orderBy: { createdAt: 'desc' },
      });
    }
    return this.prisma.worksheet.findMany({
      where: { clientId, isDeleted: false },
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(
    actor: AuthenticatedUser,
    worksheetId: string,
    dto: UpdateWorksheetDto,
  ) {
    const clientId = this.requireClient(actor);
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can update worksheets');
    }
    const worksheet = await this.prisma.worksheet.findFirst({
      where: { id: worksheetId, clientId, isDeleted: false },
    });
    if (!worksheet) throw new NotFoundException('Worksheet not found');
    return this.prisma.worksheet.update({
      where: { id: worksheet.id },
      data: {
        name: dto.name?.trim(),
        description: dto.description?.trim(),
      },
    });
  }

  async remove(actor: AuthenticatedUser, worksheetId: string) {
    const clientId = this.requireClient(actor);
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can delete worksheets');
    }
    const worksheet = await this.prisma.worksheet.findFirst({
      where: { id: worksheetId, clientId, isDeleted: false },
    });
    if (!worksheet) throw new NotFoundException('Worksheet not found');
    await this.prisma.task.updateMany({
      where: { worksheetId: worksheet.id, isDeleted: false },
      data: { isDeleted: true, deletedAt: new Date(), deletedBy: actor.userId },
    });
    await this.prisma.worksheet.update({
      where: { id: worksheet.id },
      data: { isDeleted: true, deletedAt: new Date(), deletedBy: actor.userId },
    });
    return { deleted: true, id: worksheet.id };
  }
}
