import {
  BadRequestException,
  ConflictException,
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
        // Explicit grants only — the old "name starts with entity name"
        // prefix match was fragile (it leaked any worksheet that happened to
        // begin with the entity name) and missed worksheets that did not
        // follow the convention.
        return this.prisma.worksheet.findMany({
          where: {
            clientId,
            isDeleted: false,
            assignments: {
              some: { granteeUserId: actor.userId, revokedAt: null },
            },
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

  async listAssignments(actor: AuthenticatedUser, worksheetId: string) {
    const clientId = this.requireClient(actor);
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can manage worksheet shares');
    }
    const worksheet = await this.prisma.worksheet.findFirst({
      where: { id: worksheetId, clientId, isDeleted: false },
      select: { id: true },
    });
    if (!worksheet) throw new NotFoundException('Worksheet not found');
    return this.prisma.worksheetAssignment.findMany({
      where: { worksheetId: worksheet.id, revokedAt: null },
      orderBy: { assignedAt: 'desc' },
      include: {
        grantee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            memberKind: true,
          },
        },
      },
    });
  }

  async share(
    actor: AuthenticatedUser,
    worksheetId: string,
    granteeUserId: string,
  ) {
    const clientId = this.requireClient(actor);
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can share worksheets');
    }
    if (!granteeUserId?.trim()) {
      throw new BadRequestException('granteeUserId is required');
    }
    const worksheet = await this.prisma.worksheet.findFirst({
      where: { id: worksheetId, clientId, isDeleted: false },
      select: { id: true },
    });
    if (!worksheet) throw new NotFoundException('Worksheet not found');

    const grantee = await this.prisma.user.findFirst({
      where: { id: granteeUserId, clientId, role: UserRole.CLIENT },
      select: { id: true, memberKind: true },
    });
    if (!grantee) {
      throw new BadRequestException('Grantee must be a client in this tenant');
    }
    if (grantee.memberKind !== TenantMemberKind.CLIENT_PORTAL) {
      throw new BadRequestException(
        'Worksheet shares are only meaningful for client-portal users',
      );
    }

    try {
      return await this.prisma.worksheetAssignment.upsert({
        where: {
          worksheetId_granteeUserId: {
            worksheetId: worksheet.id,
            granteeUserId,
          },
        },
        create: {
          worksheetId: worksheet.id,
          granteeUserId,
          clientId,
          assignedById: actor.userId,
        },
        update: { revokedAt: null, assignedAt: new Date() },
      });
    } catch (err) {
      throw new ConflictException(
        err instanceof Error ? err.message : 'Failed to share worksheet',
      );
    }
  }

  async unshare(
    actor: AuthenticatedUser,
    worksheetId: string,
    granteeUserId: string,
  ) {
    const clientId = this.requireClient(actor);
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can unshare worksheets');
    }
    const worksheet = await this.prisma.worksheet.findFirst({
      where: { id: worksheetId, clientId, isDeleted: false },
      select: { id: true },
    });
    if (!worksheet) throw new NotFoundException('Worksheet not found');
    await this.prisma.worksheetAssignment.updateMany({
      where: {
        worksheetId: worksheet.id,
        granteeUserId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    return { revoked: true };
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
