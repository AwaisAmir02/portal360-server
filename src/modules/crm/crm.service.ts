import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CrmCustomFieldResourceType,
  CrmLeadStatus,
  Prisma,
  UserRole,
} from '@prisma/client';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateCrmContactDto } from './dto/create-crm-contact.dto';
import { CreateCrmCustomFieldDto } from './dto/create-crm-custom-field.dto';
import { CreateCrmLeadDto } from './dto/create-crm-lead.dto';
import { CreateCrmLeadMeetingDto } from './dto/create-crm-lead-meeting.dto';
import { CreateCrmLeadNoteDto } from './dto/create-crm-lead-note.dto';
import { ListCrmLeadsQueryDto } from './dto/list-crm-leads-query.dto';
import { ReorderCrmLeadsDto } from './dto/reorder-crm-leads.dto';
import { UpdateCrmContactDto } from './dto/update-crm-contact.dto';
import { UpdateCrmCustomFieldDto } from './dto/update-crm-custom-field.dto';
import { UpdateCrmLeadDto } from './dto/update-crm-lead.dto';
import { PlanLimitsService } from '../billing/plan-limits.service';

@Injectable()
export class CrmService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException(
        'CRM is only available within a client tenant',
      );
    }
    return actor.clientId;
  }

  async listCustomFields(
    actor: AuthenticatedUser,
    resourceType?: CrmCustomFieldResourceType,
  ) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    return this.prisma.crmCustomFieldDefinition.findMany({
      where: {
        clientId,
        ...(resourceType ? { resourceType } : {}),
      },
      orderBy: [{ resourceType: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async createCustomField(actor: AuthenticatedUser, dto: CreateCrmCustomFieldDto) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const name = dto.name.trim().toLowerCase();
    const label = dto.label.trim();
    return this.prisma.crmCustomFieldDefinition.create({
      data: {
        clientId,
        resourceType: dto.resourceType,
        name,
        label,
        type: dto.type,
        options: dto.options as Prisma.InputJsonValue | undefined,
      },
    });
  }

  async updateCustomField(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateCrmCustomFieldDto,
  ) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Only team members can update custom fields',
      );
    }
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmCustomFieldDefinition.findFirst({
      where: { id, clientId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Custom field not found');
    return this.prisma.crmCustomFieldDefinition.update({
      where: { id: existing.id },
      data: {
        label: dto.label?.trim(),
        isActive: dto.isActive,
        ...(dto.options !== undefined
          ? { options: dto.options as Prisma.InputJsonValue }
          : {}),
      },
    });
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
      include: {
        parentLead: { select: { id: true, title: true } },
        convertedToClientRecord: { select: { id: true, clientName: true } },
        customFieldValues: {
          include: {
            field: {
              select: { id: true, name: true, label: true, type: true, resourceType: true },
            },
          },
        },
      },
      orderBy: [{ boardPosition: 'asc' }, { updatedAt: 'desc' }],
    });
  }

  async getStats(actor: AuthenticatedUser) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const leads = await this.prisma.crmLead.findMany({
      where: { clientId },
      select: {
        id: true,
        status: true,
        companyName: true,
        leadScore: true,
      },
    });

    const byStatus: Record<string, number> = {};
    for (const row of leads) {
      byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    }
    const uniqueCompanies = new Set(
      leads.map((x) => x.companyName?.trim()).filter((x): x is string => Boolean(x)),
    ).size;
    const scoreSum = leads.reduce((sum, row) => sum + (row.leadScore ?? 0), 0);
    const total = Math.max(leads.length, 1);
    const won = leads.filter((x) => x.status === CrmLeadStatus.CLOSED_WON).length;
    const winRate = Math.round((won / total) * 100);

    return {
      totalLeads: leads.length,
      uniqueCompanies,
      scoreSum,
      winRate,
      byStatus,
    };
  }

  async listLeadActivities(actor: AuthenticatedUser, id: string) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const lead = await this.prisma.crmLead.findFirst({
      where: { id, clientId },
      select: {
        id: true,
        title: true,
        companyName: true,
        extendedProfile: true,
      },
    });
    if (!lead) throw new NotFoundException('Lead not found');

    const profile =
      (lead.extendedProfile as Record<string, unknown> | null | undefined) ?? {};
    const notes = Array.isArray(profile.crmNotes)
      ? (profile.crmNotes as unknown[])
      : [];
    const meetings = Array.isArray(profile.crmMeetings)
      ? (profile.crmMeetings as unknown[])
      : [];

    const tasks = await this.prisma.task.findMany({
      where: {
        clientId,
        isDeleted: false,
        OR: [
          { title: { contains: lead.title, mode: Prisma.QueryMode.insensitive } },
          ...(lead.companyName
            ? [{ title: { contains: lead.companyName, mode: Prisma.QueryMode.insensitive } }]
            : []),
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        title: true,
        status: true,
        updatedAt: true,
      },
    });

    return {
      tasks,
      notes,
      meetings,
    };
  }

  async addLeadNote(actor: AuthenticatedUser, id: string, dto: CreateCrmLeadNoteDto) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only team members can add notes');
    }
    const clientId = this.requireClient(actor);
    const lead = await this.prisma.crmLead.findFirst({
      where: { id, clientId },
      select: { id: true, extendedProfile: true },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    const profile =
      (lead.extendedProfile as Record<string, unknown> | null | undefined) ?? {};
    const notes = Array.isArray(profile.crmNotes)
      ? [...(profile.crmNotes as unknown[])]
      : [];
    notes.unshift({
      id: `note_${Date.now()}`,
      content: dto.content.trim(),
      createdAt: new Date().toISOString(),
      createdByUserId: actor.userId,
    });
    await this.prisma.crmLead.update({
      where: { id: lead.id },
      data: {
        extendedProfile: {
          ...profile,
          crmNotes: notes,
        } as Prisma.InputJsonValue,
      },
    });
    return { ok: true };
  }

  async addLeadMeeting(actor: AuthenticatedUser, id: string, dto: CreateCrmLeadMeetingDto) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only team members can add meetings');
    }
    const clientId = this.requireClient(actor);
    const lead = await this.prisma.crmLead.findFirst({
      where: { id, clientId },
      select: { id: true, extendedProfile: true },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    const profile =
      (lead.extendedProfile as Record<string, unknown> | null | undefined) ?? {};
    const meetings = Array.isArray(profile.crmMeetings)
      ? [...(profile.crmMeetings as unknown[])]
      : [];
    meetings.unshift({
      id: `meeting_${Date.now()}`,
      title: dto.title.trim(),
      notes: dto.notes?.trim() ?? null,
      scheduledAt: dto.scheduledAt,
      createdAt: new Date().toISOString(),
      createdByUserId: actor.userId,
    });
    await this.prisma.crmLead.update({
      where: { id: lead.id },
      data: {
        extendedProfile: {
          ...profile,
          crmMeetings: meetings,
        } as Prisma.InputJsonValue,
      },
    });
    return { ok: true };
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
      include: {
        parentLead: { select: { id: true, title: true } },
        convertedToClientRecord: { select: { id: true, clientName: true } },
        customFieldValues: {
          include: {
            field: {
              select: { id: true, name: true, label: true, type: true, resourceType: true },
            },
          },
        },
      },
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
    await this.planLimits.assertCanCreateLead(clientId);
    const status = dto.status ?? CrmLeadStatus.NEW;
    const maxPos = await this.prisma.crmLead.aggregate({
      where: { clientId, status },
      _max: { boardPosition: true },
    });
    const boardPosition = (maxPos._max.boardPosition ?? -1) + 1;

    if (dto.parentLeadId) {
      const parent = await this.prisma.crmLead.findFirst({
        where: { id: dto.parentLeadId, clientId },
        select: { id: true },
      });
      if (!parent) {
        throw new NotFoundException('Parent lead not found in this client');
      }
    }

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

    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.crmLead.create({
        data: {
          clientId,
          title: dto.title,
          status,
          boardPosition,
          isDraft: dto.isDraft ?? false,
          parentLeadId: dto.parentLeadId,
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
          referredBy: dto.referredBy,
          referralFeeApplicable: dto.referralFeeApplicable,
          provisionalEntityTypes: dto.provisionalEntityTypes as Prisma.InputJsonValue,
          estimatedAnnualRevenue: dto.estimatedAnnualRevenue,
          numberOfEmployees: dto.numberOfEmployees,
          currentAccountant: dto.currentAccountant,
          reasonForLeaving: dto.reasonForLeaving,
          currentSoftware: dto.currentSoftware,
          outstandingLodgements: dto.outstandingLodgements,
          outstandingDebt: dto.outstandingDebt,
          servicesRequested: dto.servicesRequested as Prisma.InputJsonValue,
          engagementFrequency: dto.engagementFrequency,
          priorityService: dto.priorityService,
          urgency: dto.urgency,
          estimatedFee: dto.estimatedFee,
          feeSensitivity: dto.feeSensitivity,
          complexityRating: dto.complexityRating,
          ddStatus: dto.ddStatus,
          idVerificationStatus: dto.idVerificationStatus,
          amlCheckStatus: dto.amlCheckStatus,
          conflictCheckStatus: dto.conflictCheckStatus,
          professionalClearanceStatus: dto.professionalClearanceStatus,
          expectedCloseDate: dto.expectedCloseDate ? new Date(dto.expectedCloseDate) : undefined,
          winProbability: dto.winProbability,
          pipelineValue: dto.pipelineValue,
          lostReason: dto.lostReason,
          ...(tagsJson !== undefined ? { tags: tagsJson } : {}),
          ...(extJson !== undefined ? { extendedProfile: extJson } : {}),
        },
      });

      if (dto.customFieldValues?.length) {
        const rows = dto.customFieldValues.map((fv) => ({
          clientId,
          fieldId: fv.fieldId,
          leadId: lead.id,
          valueString: fv.valueString,
          valueNumber: fv.valueNumber,
          valueBoolean: fv.valueBoolean,
        }));
        await tx.crmCustomFieldValue.createMany({ data: rows });
      }

      return lead;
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

    if (dto.parentLeadId) {
      const parent = await this.prisma.crmLead.findFirst({
        where: { id: dto.parentLeadId, clientId },
        select: { id: true },
      });
      if (!parent) {
        throw new NotFoundException('Parent lead not found in this client');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.crmLead.update({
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
          referredBy: dto.referredBy,
          referralFeeApplicable: dto.referralFeeApplicable,
          provisionalEntityTypes: dto.provisionalEntityTypes as Prisma.InputJsonValue,
          estimatedAnnualRevenue: dto.estimatedAnnualRevenue,
          numberOfEmployees: dto.numberOfEmployees,
          currentAccountant: dto.currentAccountant,
          reasonForLeaving: dto.reasonForLeaving,
          currentSoftware: dto.currentSoftware,
          outstandingLodgements: dto.outstandingLodgements,
          outstandingDebt: dto.outstandingDebt,
          servicesRequested: dto.servicesRequested as Prisma.InputJsonValue,
          engagementFrequency: dto.engagementFrequency,
          priorityService: dto.priorityService,
          urgency: dto.urgency,
          estimatedFee: dto.estimatedFee,
          feeSensitivity: dto.feeSensitivity,
          complexityRating: dto.complexityRating,
          ddStatus: dto.ddStatus,
          idVerificationStatus: dto.idVerificationStatus,
          amlCheckStatus: dto.amlCheckStatus,
          conflictCheckStatus: dto.conflictCheckStatus,
          professionalClearanceStatus: dto.professionalClearanceStatus,
          expectedCloseDate: dto.expectedCloseDate ? new Date(dto.expectedCloseDate) : undefined,
          winProbability: dto.winProbability,
          pipelineValue: dto.pipelineValue,
          lostReason: dto.lostReason,
          isDraft: dto.isDraft ?? existing.isDraft,
          parentLeadId: dto.parentLeadId ?? existing.parentLeadId,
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
                extendedProfile: dto.extendedProfile as Prisma.InputJsonValue,
              }
            : {}),
        },
      });

      if (dto.customFieldValues) {
        // Simple upsert strategy for slice: delete existing values for provided fields, then insert new ones.
        const fieldIds = dto.customFieldValues
          .map((fv) => fv.fieldId)
          .filter((id): id is string => Boolean(id));
        if (fieldIds.length > 0) {
          await tx.crmCustomFieldValue.deleteMany({
            where: { clientId, leadId: existing.id, fieldId: { in: fieldIds } },
          });
          const rows = dto.customFieldValues.map((fv) => ({
            clientId,
            fieldId: fv.fieldId!,
            leadId: existing.id,
            valueString: fv.valueString,
            valueNumber: fv.valueNumber,
            valueBoolean: fv.valueBoolean,
          }));
          await tx.crmCustomFieldValue.createMany({ data: rows });
        }
      }

      return updated;
    });
  }

  async deleteLead(actor: AuthenticatedUser, id: string) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only team members can delete leads');
    }
    await assertNotClientPortal(
      actor,
      this.prisma,
      'CRM is not available for client portal accounts',
    );
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmLead.findFirst({
      where: { id, clientId },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Lead not found');
    await this.prisma.crmLead.delete({ where: { id: existing.id } });
    return { ok: true };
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
