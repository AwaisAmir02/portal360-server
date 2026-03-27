import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CrmLeadStatus, Prisma, UserRole } from '@prisma/client';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateCrmLeadDto } from './dto/create-crm-lead.dto';
import { ListCrmLeadsQueryDto } from './dto/list-crm-leads-query.dto';
import { UpdateCrmLeadDto } from './dto/update-crm-lead.dto';

@Injectable()
export class CrmService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException(
        'CRM is only available within a client tenant',
      );
    }
    return actor.clientId;
  }

  async listLeads(actor: AuthenticatedUser, query?: ListCrmLeadsQueryDto) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const q = query?.q?.trim();
    return this.prisma.crmLead.findMany({
      where: {
        clientId,
        ...(query?.status ? { status: query.status } : {}),
        ...(query?.assignedToUserId
          ? { assignedToUserId: query.assignedToUserId }
          : {}),
        ...(q
          ? {
              OR: [
                { title: { contains: q, mode: 'insensitive' } },
                { companyName: { contains: q, mode: 'insensitive' } },
                { email: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async getLead(actor: AuthenticatedUser, id: string) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const lead = await this.prisma.crmLead.findFirst({
      where: { id, clientId },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    return lead;
  }

  async createLead(actor: AuthenticatedUser, dto: CreateCrmLeadDto) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const tagsJson: Prisma.InputJsonValue | undefined =
      dto.tags !== undefined && dto.tags.length > 0 ? dto.tags : undefined;
    return this.prisma.crmLead.create({
      data: {
        clientId,
        title: dto.title,
        status: dto.status ?? CrmLeadStatus.NEW,
        firstName: dto.firstName,
        lastName: dto.lastName,
        email: dto.email,
        phone: dto.phone,
        companyName: dto.companyName,
        source: dto.source,
        notes: dto.notes,
        assignedToUserId: dto.assignedToUserId,
        industry: dto.industry,
        leadScore: dto.leadScore,
        ...(tagsJson !== undefined ? { tags: tagsJson } : {}),
      },
    });
  }

  async updateLead(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateCrmLeadDto,
  ) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only team members can update leads');
    }
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmLead.findFirst({
      where: { id, clientId },
    });
    if (!existing) throw new NotFoundException('Lead not found');

    if (dto.assignedToUserId) {
      const u = await this.prisma.user.findFirst({
        where: { id: dto.assignedToUserId, clientId, isActive: true },
        select: { id: true },
      });
      if (!u) throw new NotFoundException('Assignee not found in this client');
    }

    let statusHistory: Prisma.InputJsonValue | undefined;
    if (dto.status !== undefined && dto.status !== existing.status) {
      const prev = existing.status;
      const entry = {
        status: dto.status,
        previousStatus: prev,
        note: dto.statusChangeNote?.trim() ?? null,
        changedAt: new Date().toISOString(),
        changedByUserId: actor.userId,
      };
      const raw = existing.statusHistory;
      const arr = Array.isArray(raw) ? [...(raw as unknown[])] : [];
      arr.push(entry);
      statusHistory = arr as Prisma.InputJsonValue;
    }

    return this.prisma.crmLead.update({
      where: { id: existing.id },
      data: {
        title: dto.title?.trim(),
        status: dto.status,
        firstName: dto.firstName?.trim(),
        lastName: dto.lastName?.trim(),
        email: dto.email?.trim(),
        phone: dto.phone?.trim(),
        companyName: dto.companyName?.trim(),
        source: dto.source?.trim(),
        notes: dto.notes?.trim(),
        assignedToUserId: dto.assignedToUserId,
        industry: dto.industry?.trim(),
        leadScore: dto.leadScore,
        nextFollowUpAt: dto.nextFollowUpAt
          ? new Date(dto.nextFollowUpAt)
          : undefined,
        lastContactedAt: dto.lastContactedAt
          ? new Date(dto.lastContactedAt)
          : undefined,
        ...(dto.tags !== undefined
          ? {
              tags: (dto.tags.length > 0
                ? dto.tags
                : []) as Prisma.InputJsonValue,
            }
          : {}),
        ...(statusHistory !== undefined ? { statusHistory } : {}),
      },
    });
  }
}
