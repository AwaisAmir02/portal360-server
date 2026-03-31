import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CrmLeadStatus, Prisma, UserRole } from '@prisma/client';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateCrmContactDto } from './dto/create-crm-contact.dto';
import { CreateCrmLeadDto } from './dto/create-crm-lead.dto';
import { ListCrmLeadsQueryDto } from './dto/list-crm-leads-query.dto';
import { ReorderCrmLeadsDto } from './dto/reorder-crm-leads.dto';
import { UpdateCrmContactDto } from './dto/update-crm-contact.dto';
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
      orderBy: [{ boardPosition: 'asc' }, { updatedAt: 'desc' }],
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
    const status = dto.status ?? CrmLeadStatus.NEW;
    const maxPos = await this.prisma.crmLead.aggregate({
      where: { clientId, status },
      _max: { boardPosition: true },
    });
    const boardPosition = (maxPos._max.boardPosition ?? -1) + 1;

    const tagsJson: Prisma.InputJsonValue | undefined =
      dto.tags !== undefined && dto.tags.length > 0 ? dto.tags : undefined;
    if (dto.extendedProfile !== undefined) {
      const raw = JSON.stringify(dto.extendedProfile);
      if (raw.length > 500_000) {
        throw new BadRequestException('extendedProfile payload too large');
      }
    }
    const extJson: Prisma.InputJsonValue | undefined =
      dto.extendedProfile !== undefined
        ? (dto.extendedProfile as Prisma.InputJsonValue)
        : undefined;
    return this.prisma.crmLead.create({
      data: {
        clientId,
        title: dto.title,
        status,
        boardPosition,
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
        ...(extJson !== undefined ? { extendedProfile: extJson } : {}),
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

    let nextBoardPosition: number | undefined;
    if (dto.status !== undefined && dto.status !== existing.status) {
      if (dto.boardPosition !== undefined) {
        nextBoardPosition = dto.boardPosition;
      } else {
        const maxPos = await this.prisma.crmLead.aggregate({
          where: { clientId, status: dto.status, id: { not: id } },
          _max: { boardPosition: true },
        });
        nextBoardPosition = (maxPos._max.boardPosition ?? -1) + 1;
      }
    } else if (dto.boardPosition !== undefined) {
      nextBoardPosition = dto.boardPosition;
    }

    if (dto.extendedProfile !== undefined) {
      const raw = JSON.stringify(dto.extendedProfile);
      if (raw.length > 500_000) {
        throw new BadRequestException('extendedProfile payload too large');
      }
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
        ...(nextBoardPosition !== undefined
          ? { boardPosition: nextBoardPosition }
          : {}),
        ...(dto.tags !== undefined
          ? {
              tags: (dto.tags.length > 0
                ? dto.tags
                : []) as Prisma.InputJsonValue,
            }
          : {}),
        ...(statusHistory !== undefined ? { statusHistory } : {}),
        ...(dto.extendedProfile !== undefined
          ? {
              extendedProfile:
                dto.extendedProfile as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
  }

  async reorderLeadsInColumn(
    actor: AuthenticatedUser,
    dto: ReorderCrmLeadsDto,
  ) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only team members can reorder leads');
    }
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const unique = [...new Set(dto.orderedIds)];
    if (unique.length !== dto.orderedIds.length) {
      throw new BadRequestException('Duplicate lead ids in order');
    }
    if (unique.length === 0) {
      return { ok: true };
    }
    const leads = await this.prisma.crmLead.findMany({
      where: { id: { in: unique }, clientId },
      select: { id: true },
    });
    if (leads.length !== unique.length) {
      throw new NotFoundException('One or more leads were not found');
    }
    await this.prisma.$transaction(
      unique.map((leadId, index) =>
        this.prisma.crmLead.update({
          where: { id: leadId },
          data: { boardPosition: index, status: dto.status },
        }),
      ),
    );
    return { ok: true };
  }

  // --- CRM contacts (people), distinct from workspace Users ---

  async listContacts(actor: AuthenticatedUser, q?: string) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const term = q?.trim();
    return this.prisma.crmContact.findMany({
      where: {
        clientId,
        ...(term
          ? {
              OR: [
                { email: { contains: term, mode: 'insensitive' } },
                { firstName: { contains: term, mode: 'insensitive' } },
                { lastName: { contains: term, mode: 'insensitive' } },
                { companyName: { contains: term, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        crmLead: { select: { id: true, title: true } },
      },
    });
  }

  async createContact(actor: AuthenticatedUser, dto: CreateCrmContactDto) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const hasName =
      Boolean(dto.firstName?.trim()) || Boolean(dto.lastName?.trim());
    const hasEmail = Boolean(dto.email?.trim());
    const hasPhone = Boolean(dto.phone?.trim());
    if (!hasName && !hasEmail && !hasPhone) {
      throw new BadRequestException(
        'Provide at least an email, phone, or first/last name',
      );
    }
    if (dto.crmLeadId) {
      const lead = await this.prisma.crmLead.findFirst({
        where: { id: dto.crmLeadId, clientId },
        select: { id: true },
      });
      if (!lead) throw new NotFoundException('Lead not found for this client');
    }
    return this.prisma.crmContact.create({
      data: {
        clientId,
        firstName: dto.firstName?.trim(),
        lastName: dto.lastName?.trim(),
        email: dto.email?.trim(),
        phone: dto.phone?.trim(),
        jobTitle: dto.jobTitle?.trim(),
        companyName: dto.companyName?.trim(),
        crmLeadId: dto.crmLeadId,
        notes: dto.notes?.trim(),
      },
      include: {
        crmLead: { select: { id: true, title: true } },
      },
    });
  }

  async updateContact(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateCrmContactDto,
  ) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only team members can update contacts');
    }
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmContact.findFirst({
      where: { id, clientId },
    });
    if (!existing) throw new NotFoundException('Contact not found');
    if (dto.crmLeadId) {
      const lead = await this.prisma.crmLead.findFirst({
        where: { id: dto.crmLeadId, clientId },
        select: { id: true },
      });
      if (!lead) throw new NotFoundException('Lead not found for this client');
    }
    return this.prisma.crmContact.update({
      where: { id: existing.id },
      data: {
        firstName: dto.firstName?.trim(),
        lastName: dto.lastName?.trim(),
        email: dto.email?.trim(),
        phone: dto.phone?.trim(),
        jobTitle: dto.jobTitle?.trim(),
        companyName: dto.companyName?.trim(),
        notes: dto.notes?.trim(),
        ...(dto.crmLeadId === null
          ? { crmLeadId: null }
          : dto.crmLeadId !== undefined
            ? { crmLeadId: dto.crmLeadId }
            : {}),
      },
      include: {
        crmLead: { select: { id: true, title: true } },
      },
    });
  }

  async deleteContact(actor: AuthenticatedUser, id: string) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only team members can delete contacts');
    }
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmContact.findFirst({
      where: { id, clientId },
    });
    if (!existing) throw new NotFoundException('Contact not found');
    await this.prisma.crmContact.delete({ where: { id: existing.id } });
    return { ok: true };
  }
}
