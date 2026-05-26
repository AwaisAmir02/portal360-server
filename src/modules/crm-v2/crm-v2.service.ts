import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CrmCustomFieldAttachToV2,
  CrmEditActorKindV2,
  IntegrationProvider,
  Prisma,
  StoredAssetResourceType,
  TenantMemberKind,
  UserRole,
} from '@prisma/client';
import { hash } from 'bcrypt';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  assertNotClientPortal,
  resolveTenantMemberKind,
} from '../../common/utils/tenant-member-policy.util';
import { EmailService } from '../../email/email.service';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../storage/storage.service';
import { WorkflowAutomationService } from '../workflow-automation/workflow-automation.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { ComplianceLodgementService } from '../compliance-lodgement/compliance-lodgement.service';
import { mapJsonToXeroContactMapped } from '../integrations/mapping/xero/xero-contact.mapper';
import type { XeroContactMapped } from '../integrations/mapping/xero/xero-contact.mapper';
import { mapJsonToMyobCustomerMapped } from '../integrations/mapping/myob/myob-customer.mapper';
import { mapJsonToQuickbooksCustomer } from '../integrations/mapping/quickbooks/quickbooks-entity.mapper';
import {
  BasFrequencyInput,
  ContactRoleInput,
  CreateAddClientWizardDto,
  EntityStatusInput,
  EntityTypeInput,
} from './dto/create-add-client-wizard.dto';
import { CreateEntityFromXeroSyncedContactDto } from './dto/create-entity-from-xero-synced-contact.dto';
import { CreateEntityFromMyobSyncedContactDto } from './dto/create-entity-from-myob-synced-contact.dto';
import { CreateEntityFromQuickbooksSyncedContactDto } from './dto/create-entity-from-quickbooks-synced-contact.dto';
import { CreateCrmV2ContactDto } from './dto/create-crm-v2-contact.dto';
import type { CreateCrmClientRecordDto } from './dto/create-crm-client-record.dto';
import { ListCrmV2EntitiesDto } from './dto/list-crm-v2-entities.dto';
import type { SendCrmClientRecordInviteDto } from './dto/send-crm-client-record-invite.dto';
import type { SendCrmEntityInviteDto } from './dto/send-crm-entity-invite.dto';
import { UpdateCrmV2ContactDto } from './dto/update-crm-v2-contact.dto';
import type { UpdateCrmClientRecordDto } from './dto/update-crm-client-record.dto';
import { UpdateCrmV2EntityDto } from './dto/update-crm-v2-entity.dto';
import { mapJsonToXeroInvoiceMapped } from '../integrations/mapping/xero/xero-invoice.mapper';
import { parseAbrSearchByAbnXml } from './abr-search-xml.util';

import { resolveTenantPortalBrowserOrigin } from '../../config/portal-domains';

function resolvePortalPublicAssetUrl(
  pathOrUrl: string | null | undefined,
): string | null {
  if (!pathOrUrl?.trim()) return null;
  const t = pathOrUrl.trim();
  if (t.startsWith('https://') || t.startsWith('http://')) return t;
  const base = resolveTenantPortalBrowserOrigin(process.env);
  if (!base) return null;
  return t.startsWith('/') ? `${base}${t}` : `${base}/${t}`;
}

@Injectable()
export class CrmV2Service {
  private readonly logger = new Logger(CrmV2Service.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowAutomation: WorkflowAutomationService,
    private readonly email: EmailService,
    private readonly storage: StorageService,
    private readonly planLimits: PlanLimitsService,
    private readonly complianceLodgement: ComplianceLodgementService,
  ) { }

  // ── Client records (group/household) ───────────────────────────────────────
  async createClientRecord(actor: AuthenticatedUser, dto: CreateCrmClientRecordDto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    await this.planLimits.assertCanCreateWorkspace(clientId);

    const profile = {
      imageUrl: dto.identity.imageUrl?.trim() || undefined,
      comms: dto.comms ? { ...(dto.comms as unknown as Record<string, unknown>) } : undefined,
      aml: dto.aml ? { ...(dto.aml as unknown as Record<string, unknown>) } : undefined,
      internal: dto.internal
        ? { ...(dto.internal as unknown as Record<string, unknown>) }
        : undefined,
    } satisfies Record<string, unknown>;

    const record = await this.prisma.crmClientRecordV2.create({
      data: {
        clientId,
        createdById: actor.userId,
        clientNumber: dto.identity.clientNumber?.trim() || null,
        clientName: dto.identity.clientName.trim(),
        clientType: dto.identity.clientType,
        clientStatus: dto.identity.clientStatus ?? 'Active',
        clientSinceDate: dto.identity.clientSinceDate ? new Date(dto.identity.clientSinceDate) : null,
        clientTier: dto.identity.clientTier ?? null,
        industry: dto.identity.industry?.trim() || null,
        tags: dto.identity.tags ? dto.identity.tags : undefined,
        primaryContactId: dto.relationships?.primaryContactId?.trim() || null,
        secondaryContactId: dto.relationships?.secondaryContactId?.trim() || null,
        primaryEntityId: dto.relationships?.primaryEntityId?.trim() || null,
        profile: profile as unknown as Prisma.InputJsonValue,
      },
      select: {
        id: true,
        clientNumber: true,
        clientName: true,
        clientType: true,
        clientStatus: true,
        createdAt: true,
      },
    });

    // Save custom field values if provided
    if (dto.customFieldValues?.length) {
      await this.saveCustomFieldValues(this.prisma, clientId, null, null, dto.customFieldValues);
    }

    return { record };
  }

  async listClientRecords(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    const where: Prisma.CrmClientRecordV2WhereInput = { clientId };

    // CLIENT_PORTAL users may only see client records that link to one of
    // their allowed entities. STAFF (and tenant owners) still see everything.
    if (actor.role === UserRole.CLIENT) {
      const kind = await resolveTenantMemberKind(actor, this.prisma);
      if (kind === TenantMemberKind.CLIENT_PORTAL) {
        const allowedIds = await this.getAllowedEntityIdsForContact(
          clientId,
          actor.email,
        );
        if (allowedIds.size === 0) {
          return { rows: [] };
        }
        where.entityLinks = {
          some: { entityId: { in: Array.from(allowedIds) } },
        };
      }
    }

    const rows = await this.prisma.crmClientRecordV2.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        clientNumber: true,
        clientName: true,
        clientType: true,
        clientStatus: true,
        clientSinceDate: true,
        primaryEntityId: true,
        primaryContactId: true,
        updatedAt: true,
        tagsRelation: {
          select: {
            tag: true,
          },
        },
        /** Needed for CRM table + hierarchy: match entities to groups without N+1 detail calls */
        entityLinks: {
          select: {
            entity: {
              select: {
                id: true,
                entityName: true,
                entityType: true,
                status: true,
                parentEntityId: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    const mappedRows = rows.map((row) => ({
      ...row,
      tags: (row as any).tagsRelation,
    }));
    return { rows: mappedRows };
  }

  async getClientRecord(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);

    // Enforce the entity allow-list for CLIENT_PORTAL on single-record reads —
    // a portal user must only resolve records linked to one of their entities.
    if (actor.role === UserRole.CLIENT) {
      const kind = await resolveTenantMemberKind(actor, this.prisma);
      if (kind === TenantMemberKind.CLIENT_PORTAL) {
        const allowedIds = await this.getAllowedEntityIdsForContact(
          clientId,
          actor.email,
        );
        if (allowedIds.size === 0) {
          throw new NotFoundException('Client record not found');
        }
        const linked = await this.prisma.crmClientRecordEntityLinkV2.findFirst({
          where: {
            clientId,
            recordId: id,
            entityId: { in: Array.from(allowedIds) },
          },
          select: { id: true },
        });
        if (!linked) {
          throw new NotFoundException('Client record not found');
        }
      }
    }

    const record = await this.prisma.crmClientRecordV2.findFirst({
      where: { id, clientId },
      include: {
        tagsRelation: {
          include: {
            tag: true,
          },
        },
        primaryContact: {
          select: { id: true, firstName: true, lastName: true, email: true, phone: true },
        },
        secondaryContact: {
          select: { id: true, firstName: true, lastName: true, email: true, phone: true },
        },
        primaryEntity: { select: { id: true, entityName: true, entityType: true } },
        entityLinks: {
          select: {
            entity: { select: { id: true, entityName: true, entityType: true, parentEntityId: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
        contactLinks: {
          select: {
            allowedEntityIds: true,
            contact: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!record) throw new NotFoundException('Client record not found');
    const mappedRecord = {
      ...record,
      tags: (record as any).tagsRelation,
    };
    return { record: mappedRecord };
  }

  async linkClientRecordEntity(actor: AuthenticatedUser, recordId: string, entityId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const rid = recordId.trim();
    const eid = entityId.trim();
    if (!rid || !eid) throw new BadRequestException('Invalid ids');

    const record = await this.prisma.crmClientRecordV2.findFirst({
      where: { id: rid, clientId },
      select: { id: true },
    });
    if (!record) throw new NotFoundException('Client record not found');

    const entity = await this.prisma.crmEntityV2.findFirst({
      where: { id: eid, clientId },
      select: { id: true },
    });
    if (!entity) throw new BadRequestException('Entity not found');

    await this.prisma.crmClientRecordEntityLinkV2.upsert({
      where: { recordId_entityId: { recordId: rid, entityId: eid } },
      update: {},
      create: { clientId, recordId: rid, entityId: eid },
    });
    return { linked: true };
  }

  async unlinkClientRecordEntity(actor: AuthenticatedUser, recordId: string, entityId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const rid = recordId.trim();
    const eid = entityId.trim();
    await this.prisma.crmClientRecordEntityLinkV2.deleteMany({
      where: { clientId, recordId: rid, entityId: eid },
    });
    return { unlinked: true };
  }

  async linkClientRecordContact(
    actor: AuthenticatedUser,
    recordId: string,
    contactId: string,
    allowedEntityIds?: string[],
  ) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const rid = recordId.trim();
    const cid = contactId.trim();
    if (!rid || !cid) throw new BadRequestException('Invalid ids');

    const record = await this.prisma.crmClientRecordV2.findFirst({
      where: { id: rid, clientId },
      select: { id: true },
    });
    if (!record) throw new NotFoundException('Client record not found');

    const contact = await this.prisma.crmContactV2.findFirst({
      where: { id: cid, clientId },
      select: { id: true },
    });
    if (!contact) throw new BadRequestException('Contact not found');

    await this.prisma.crmClientRecordContactLinkV2.upsert({
      where: { recordId_contactId: { recordId: rid, contactId: cid } },
      update: { allowedEntityIds: allowedEntityIds ?? [] },
      create: { clientId, recordId: rid, contactId: cid, allowedEntityIds: allowedEntityIds ?? [] },
    });
    return { linked: true };
  }

  async unlinkClientRecordContact(actor: AuthenticatedUser, recordId: string, contactId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const rid = recordId.trim();
    const cid = contactId.trim();
    await this.prisma.crmClientRecordContactLinkV2.deleteMany({
      where: { clientId, recordId: rid, contactId: cid },
    });
    return { unlinked: true };
  }

  async updateClientRecord(actor: AuthenticatedUser, id: string, dto: UpdateCrmClientRecordDto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);

    const existing = await this.prisma.crmClientRecordV2.findFirst({
      where: { id, clientId },
      select: { id: true, profile: true },
    });
    if (!existing) throw new NotFoundException('Client record not found');

    const existingProfile =
      typeof existing.profile === 'object' && existing.profile
        ? (existing.profile as Record<string, unknown>)
        : {};
    const nextProfile = {
      ...existingProfile,
      ...(dto.comms !== undefined
        ? { comms: dto.comms ? { ...(dto.comms as unknown as Record<string, unknown>) } : null }
        : {}),
      ...(dto.aml !== undefined
        ? { aml: dto.aml ? { ...(dto.aml as unknown as Record<string, unknown>) } : null }
        : {}),
      ...(dto.internal !== undefined
        ? {
          internal: dto.internal
            ? { ...(dto.internal as unknown as Record<string, unknown>) }
            : null,
        }
        : {}),
      ...(dto.identity?.imageUrl !== undefined
        ? { imageUrl: dto.identity.imageUrl.trim() || null }
        : {}),
    };

    const record = await this.prisma.crmClientRecordV2.update({
      where: { id },
      data: {
        clientNumber:
          dto.identity?.clientNumber !== undefined ? dto.identity.clientNumber?.trim() || null : undefined,
        clientName: dto.identity?.clientName !== undefined ? dto.identity.clientName.trim() : undefined,
        clientType: dto.identity?.clientType !== undefined ? dto.identity.clientType : undefined,
        clientStatus: dto.identity?.clientStatus !== undefined ? dto.identity.clientStatus ?? 'Active' : undefined,
        clientSinceDate:
          dto.identity?.clientSinceDate !== undefined
            ? dto.identity.clientSinceDate
              ? new Date(dto.identity.clientSinceDate)
              : null
            : undefined,
        clientTier: dto.identity?.clientTier !== undefined ? dto.identity.clientTier ?? null : undefined,
        industry: dto.identity?.industry !== undefined ? dto.identity.industry?.trim() || null : undefined,
        tags: dto.identity?.tags !== undefined ? (dto.identity.tags ?? undefined) : undefined,
        primaryContactId:
          dto.relationships?.primaryContactId !== undefined
            ? dto.relationships.primaryContactId?.trim() || null
            : undefined,
        secondaryContactId:
          dto.relationships?.secondaryContactId !== undefined
            ? dto.relationships.secondaryContactId?.trim() || null
            : undefined,
        primaryEntityId:
          dto.relationships?.primaryEntityId !== undefined
            ? dto.relationships.primaryEntityId?.trim() || null
            : undefined,
        profile: nextProfile as unknown as Prisma.InputJsonValue,
      },
      select: { id: true, clientName: true, updatedAt: true },
    });

    // Save custom field values if provided
    if (dto.customFieldValues?.length) {
      await this.saveCustomFieldValues(this.prisma, clientId, null, null, dto.customFieldValues);
    }

    return { record };
  }

  async sendClientRecordInvite(actor: AuthenticatedUser, dto: SendCrmClientRecordInviteDto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const email = dto.email.trim().toLowerCase();
    if (!email) throw new BadRequestException('Email is required');

    if (dto.recordId) {
      const ok = await this.prisma.crmClientRecordV2.findFirst({
        where: { id: dto.recordId, clientId },
        select: { id: true },
      });
      if (!ok) throw new BadRequestException('Client record not found');
    }

    const token = `crm_inv_${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14);
    await this.prisma.crmClientRecordInviteV2.create({
      data: {
        clientId,
        recordId: dto.recordId ?? null,
        email,
        token,
        expiresAt,
        createdById: actor.userId,
      },
    });

    const tenant = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { name: true, logo: true },
    });
    const orgName = tenant?.name?.trim() || 'Your practice';

    await this.email.sendTemplateEmail({
      to: email,
      subject: `Portal360 — Complete your client profile (${orgName})`,
      template: 'crm_client_invite',
      payload: {
        token,
        expiresAt: expiresAt.toISOString(),
        organizationName: orgName,
        organizationLogo: tenant?.logo ?? null,
      },
    });

    return { sent: true, token, expiresAt: expiresAt.toISOString() };
  }

  async getClientRecordInvite(token: string) {
    const trimmed = token.trim();
    const row = await this.prisma.crmClientRecordInviteV2.findFirst({
      where: { token: trimmed },
      include: {
        client: { select: { name: true, logo: true } },
      },
    });
    if (!row) throw new NotFoundException('Invite not found');
    if (row.expiresAt.getTime() < Date.now()) throw new ForbiddenException('Invite expired');
    return {
      invite: {
        email: row.email,
        expiresAt: row.expiresAt.toISOString(),
        acceptedAt: row.acceptedAt?.toISOString() ?? null,
        recordId: row.recordId,
        payload: row.payload,
      },
      tenant: {
        name: row.client.name,
        logoUrl: resolvePortalPublicAssetUrl(row.client.logo),
      },
    };
  }

  async submitClientRecordInvite(token: string, dto: CreateCrmClientRecordDto) {
    const trimmed = token.trim();
    const invite = await this.prisma.crmClientRecordInviteV2.findFirst({
      where: { token: trimmed },
      select: { id: true, clientId: true, recordId: true, expiresAt: true, acceptedAt: true, email: true },
    });
    if (!invite) throw new NotFoundException('Invite not found');
    if (invite.expiresAt.getTime() < Date.now()) throw new ForbiddenException('Invite expired');
    if (!invite.recordId) await this.planLimits.assertCanCreateWorkspace(invite.clientId);

    const record = await this.prisma.$transaction(async (tx) => {
      // For public invites we don't have an authenticated staff user; attribute to tenant owner if available.
      const owner = await tx.user.findFirst({
        where: { clientId: invite.clientId, role: UserRole.USER },
        select: { id: true },
      });
      if (!owner?.id) throw new ForbiddenException('Workspace owner not found');
      const createdById = owner.id;

      const provisionalClientNumber = `AUTO-${randomBytes(4).toString('hex').toUpperCase()}`;

      let resolvedClientNumber: string | null = provisionalClientNumber;
      let resolvedClientTier: string | null = null;
      let resolvedClientStatus: string = dto.identity.clientStatus ?? 'Active';
      let resolvedClientSince: Date | null = new Date();
      let resolvedTags: Prisma.InputJsonValue = [] as unknown as Prisma.InputJsonValue;

      if (invite.recordId) {
        const existing = await tx.crmClientRecordV2.findUnique({
          where: { id: invite.recordId },
          select: {
            clientNumber: true,
            clientTier: true,
            clientStatus: true,
            clientSinceDate: true,
            tags: true,
          },
        });
        if (existing) {
          resolvedClientNumber =
            existing.clientNumber?.trim() || provisionalClientNumber;
          resolvedClientTier = existing.clientTier ?? null;
          resolvedClientStatus = existing.clientStatus ?? resolvedClientStatus;
          resolvedClientSince = existing.clientSinceDate ?? resolvedClientSince;
          if (existing.tags !== null && existing.tags !== undefined) {
            resolvedTags = existing.tags as Prisma.InputJsonValue;
          }
        }
      }

      let resolvedPrimaryContactId =
        dto.relationships?.primaryContactId?.trim() || null;
      const inline = dto.invitePrimaryContact;
      if (!resolvedPrimaryContactId && inline?.email?.trim()) {
        const createdContact = await tx.crmContactV2.create({
          data: {
            clientId: invite.clientId,
            entityId: null,
            createdById,
            firstName: inline.firstName.trim(),
            lastName: inline.lastName.trim(),
            email: inline.email.trim().toLowerCase(),
            phone: (inline.phone ?? '').trim(),
            role: 'Other',
            hasPortalAccess: false,
            isPrimaryContact: false,
          },
        });
        resolvedPrimaryContactId = createdContact.id;
      }

      const payload = {
        clientId: invite.clientId,
        createdById,
        clientNumber: resolvedClientNumber,
        clientName: dto.identity.clientName.trim(),
        clientType: dto.identity.clientType,
        clientStatus: resolvedClientStatus,
        clientSinceDate: resolvedClientSince,
        clientTier: resolvedClientTier,
        industry: dto.identity.industry?.trim() || null,
        tags: resolvedTags,
        primaryContactId: resolvedPrimaryContactId,
        secondaryContactId: dto.relationships?.secondaryContactId?.trim() || null,
        primaryEntityId: dto.relationships?.primaryEntityId?.trim() || null,
        profile: {
          comms: dto.comms ? { ...(dto.comms as unknown as Record<string, unknown>) } : undefined,
          aml: dto.aml ? { ...(dto.aml as unknown as Record<string, unknown>) } : undefined,
          internal: dto.internal
            ? { ...(dto.internal as unknown as Record<string, unknown>) }
            : undefined,
        } as unknown as Prisma.InputJsonValue,
      } satisfies Prisma.CrmClientRecordV2UncheckedCreateInput;

      const rec = invite.recordId
        ? await tx.crmClientRecordV2.update({
          where: { id: invite.recordId },
          data: payload as unknown as Prisma.CrmClientRecordV2UpdateInput,
          select: { id: true, clientName: true },
        })
        : await tx.crmClientRecordV2.create({
          data: payload as unknown as Prisma.CrmClientRecordV2CreateInput,
          select: { id: true, clientName: true },
        });

      await tx.crmClientRecordInviteV2.update({
        where: { id: invite.id },
        data: { acceptedAt: new Date() },
      });

      return rec;
    });

    return { record };
  }

  async sendEntityInvite(actor: AuthenticatedUser, dto: SendCrmEntityInviteDto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const email = String(dto.email ?? '').trim().toLowerCase();
    if (!email) throw new BadRequestException('Email is required');

    if (dto.clientRecordId) {
      const recordId = String(dto.clientRecordId ?? '').trim();
      if (!recordId) throw new BadRequestException('Client record id is invalid');
      const ok = await this.prisma.crmClientRecordV2.findFirst({
        where: { id: recordId, clientId },
        select: { id: true },
      });
      if (!ok) throw new BadRequestException('Client record not found');
    }

    if (dto.seedParentEntityId) {
      const parentId = String(dto.seedParentEntityId ?? '').trim();
      if (!parentId) throw new BadRequestException('Parent entity id is invalid');
      const ok = await this.prisma.crmEntityV2.findFirst({
        where: { id: parentId, clientId },
        select: { id: true },
      });
      if (!ok) throw new BadRequestException('Parent entity not found');
    }

    const token = `crm_ent_inv_${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14);
    await this.prisma.crmEntityInviteV2.create({
      data: {
        clientId,
        email,
        token,
        expiresAt,
        clientRecordId: dto.clientRecordId ?? null,
        seedParentEntityId: dto.seedParentEntityId ?? null,
        createdById: actor.userId,
      },
    });

    const tenant = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { name: true, logo: true },
    });
    const orgName = tenant?.name?.trim() || 'Your practice';

    await this.email.sendTemplateEmail({
      to: email,
      subject: `Portal360 — Complete entity details (${orgName})`,
      template: 'crm_entity_invite',
      payload: {
        token,
        expiresAt: expiresAt.toISOString(),
        organizationName: orgName,
        organizationLogo: tenant?.logo ?? null,
      },
    });

    return { sent: true, token, expiresAt: expiresAt.toISOString() };
  }

  async getEntityInvite(token: string) {
    const trimmed = token.trim();
    const row = await this.prisma.crmEntityInviteV2.findFirst({
      where: { token: trimmed },
      include: {
        client: { select: { name: true, logo: true } },
      },
    });
    if (!row) throw new NotFoundException('Invite not found');
    if (row.expiresAt.getTime() < Date.now()) throw new ForbiddenException('Invite expired');
    return {
      invite: {
        email: row.email,
        expiresAt: row.expiresAt.toISOString(),
        acceptedAt: row.acceptedAt?.toISOString() ?? null,
        clientRecordId: row.clientRecordId,
        seedParentEntityId: row.seedParentEntityId,
        payload: row.payload,
      },
      tenant: {
        name: row.client.name,
        logoUrl: resolvePortalPublicAssetUrl(row.client.logo),
      },
    };
  }

  async submitEntityInvite(token: string, dto: CreateAddClientWizardDto) {
    const trimmed = token.trim();
    const invite = await this.prisma.crmEntityInviteV2.findFirst({
      where: { token: trimmed },
      select: {
        id: true,
        clientId: true,
        expiresAt: true,
        acceptedAt: true,
        email: true,
        clientRecordId: true,
        seedParentEntityId: true,
      },
    });
    if (!invite) throw new NotFoundException('Invite not found');
    if (invite.expiresAt.getTime() < Date.now()) throw new ForbiddenException('Invite expired');

    const res = await this.prisma.$transaction(async (tx) => {
      const owner = await tx.user.findFirst({
        where: { clientId: invite.clientId, role: UserRole.USER },
        select: { id: true },
      });
      if (!owner?.id) throw new ForbiddenException('Workspace owner not found');

      const actor = { userId: owner.id, clientId: invite.clientId, role: UserRole.USER } as any as AuthenticatedUser;

      // If the invite provided a parent entity seed, apply it only when the invitee didn't choose a parent.
      const payload: CreateAddClientWizardDto = {
        ...(dto as any),
        entity: {
          ...(dto.entity as any),
          parentEntityId: (dto.entity.parentEntityId?.trim() || invite.seedParentEntityId || undefined) as any,
        },
      };

      const created = await this.addClientWizard(actor, payload);

      if (invite.clientRecordId) {
        await tx.crmClientRecordEntityLinkV2.upsert({
          where: { recordId_entityId: { recordId: invite.clientRecordId, entityId: created.entity.id } },
          create: { clientId: invite.clientId, recordId: invite.clientRecordId, entityId: created.entity.id },
          update: {},
        });
      }

      await tx.crmEntityInviteV2.update({
        where: { id: invite.id },
        data: { acceptedAt: new Date() },
      });

      return created;
    });

    return { entity: res.entity };
  }

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client tenant required');
    return actor.clientId;
  }

  private async getProtectedFieldSet(clientId: string, attachTo: 'ENTITY' | 'CONTACT') {
    const rows = await this.prisma.crmFieldProtectionPolicyV2.findMany({
      where: { clientId, attachTo, isProtected: true },
      select: { fieldKey: true },
    });
    return new Set(rows.map((x) => x.fieldKey));
  }

  private applyMask(value: string | null | undefined) {
    if (!value) return value ?? null;
    return '*'.repeat(Math.min(8, Math.max(4, value.length)));
  }

  /** Shape custom field values for API detail responses (mask when the field is sensitive). */
  private serializeCustomFieldValueForDetail(
    v: {
      id: string;
      fieldId: string;
      valueString?: string | null;
      valueNumber?: number | null;
      valueBoolean?: boolean | null;
      value?: string | null;
      valueJson?: unknown;
      field: { id: string; label: string; type: string; isMasked: boolean };
    },
  ) {
    const f = v.field;
    let raw = '';
    if (v.valueBoolean !== null && v.valueBoolean !== undefined) {
      raw = v.valueBoolean ? 'Yes' : 'No';
    } else if (v.valueNumber !== null && v.valueNumber !== undefined && !Number.isNaN(v.valueNumber)) {
      raw = String(v.valueNumber);
    } else if (v.valueString != null && String(v.valueString).trim()) {
      raw = String(v.valueString).trim();
    } else if (v.value != null && String(v.value).trim()) {
      raw = String(v.value).trim();
    } else if (v.valueJson !== null && v.valueJson !== undefined) {
      try {
        raw = JSON.stringify(v.valueJson);
      } catch {
        raw = '';
      }
    }
    const display = raw && f.isMasked ? (this.applyMask(raw) as string) : raw;
    return {
      id: v.id,
      fieldId: f.id,
      label: f.label,
      type: f.type,
      isMasked: f.isMasked,
      value: display || null,
    };
  }

  private normalizeAuState(state?: string | null) {
    if (!state) return undefined;
    const value = state.trim().toUpperCase();
    const allowed = new Set(['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT']);
    if (!allowed.has(value)) {
      throw new BadRequestException('Invalid AU state. Use NSW/VIC/QLD/WA/SA/TAS/ACT/NT');
    }
    return value;
  }

  /**
   * Login uses {@link User}; CRM stores a duplicate portal password on {@link CrmContactV2}.
   * Keep them in sync so client portal users can sign in with contact email + portal password.
   */
  private async syncPortalLoginUser(
    db: Prisma.TransactionClient | PrismaService,
    params: {
      clientId: string;
      email: string;
      passwordHash: string | null;
      hasPortalAccess: boolean;
    },
  ): Promise<void> {
    const emailNorm = params.email.trim().toLowerCase();
    if (!emailNorm) return;

    if (!params.hasPortalAccess) {
      const portalUser = await db.user.findFirst({
        where: {
          email: emailNorm,
          clientId: params.clientId,
          memberKind: TenantMemberKind.CLIENT_PORTAL,
        },
      });
      if (portalUser) {
        await db.user.update({
          where: { id: portalUser.id },
          data: { isActive: false },
        });
      }
      return;
    }

    if (!params.passwordHash) {
      return;
    }

    const existing = await db.user.findUnique({
      where: { email: emailNorm },
    });
    if (!existing) {
      await this.planLimits.assertCanCreateUser(params.clientId);
    }
    if (existing) {
      if (existing.clientId !== params.clientId) {
        throw new ConflictException(
          `This email is already registered to another workspace. Use a different contact email for portal access.`,
        );
      }
      if (existing.role === UserRole.USER) {
        throw new ConflictException(
          `This email belongs to the workspace owner account; it cannot be used as a client portal login.`,
        );
      }
      if (existing.memberKind === TenantMemberKind.STAFF) {
        throw new ConflictException(
          `This email is already used by a team member in this workspace. Use another email for the client portal.`,
        );
      }
      await db.user.update({
        where: { id: existing.id },
        data: {
          passwordHash: params.passwordHash,
          role: UserRole.CLIENT,
          memberKind: TenantMemberKind.CLIENT_PORTAL,
          isActive: true,
        },
      });
      return;
    }

    await db.user.create({
      data: {
        email: emailNorm,
        passwordHash: params.passwordHash,
        role: UserRole.CLIENT,
        memberKind: TenantMemberKind.CLIENT_PORTAL,
        clientId: params.clientId,
      },
    });
  }

  /**
   * Recreate/update login user from CRM contact (fixes rows created before User sync existed).
   */
  async syncPortalLoginFromContact(actor: AuthenticatedUser, contactId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const contact = await this.prisma.crmContactV2.findFirst({
      where: { id: contactId, clientId },
      select: { email: true, hasPortalAccess: true, portalPassword: true },
    });
    if (!contact) throw new NotFoundException('Contact not found');
    await this.syncPortalLoginUser(this.prisma, {
      clientId,
      email: contact.email,
      passwordHash: contact.portalPassword,
      hasPortalAccess: contact.hasPortalAccess,
    });
    return { synced: true };
  }

  private splitXeroContactNames(mapped: XeroContactMapped): {
    firstName: string;
    lastName: string;
    contactEmail: string;
  } {
    const blank = '-';
    if (mapped.firstName?.trim() || mapped.lastName?.trim()) {
      return {
        firstName: mapped.firstName?.trim() || blank,
        lastName: mapped.lastName?.trim() || blank,
        contactEmail: mapped.email?.trim() ?? '',
      };
    }
    const raw = mapped.name.trim();
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length === 0) {
      return { firstName: 'Contact', lastName: blank, contactEmail: mapped.email?.trim() ?? '' };
    }
    if (parts.length === 1) {
      return { firstName: parts[0], lastName: blank, contactEmail: mapped.email?.trim() ?? '' };
    }
    return {
      firstName: parts[0],
      lastName: parts.slice(1).join(' '),
      contactEmail: mapped.email?.trim() ?? '',
    };
  }

  /**
   * Creates a CRM entity (+ primary contact) from a synced `SyncedExternalRecord` Xero contact row.
   * Idempotent per Xero ContactID within the workspace.
   */
  async createEntityFromXeroSyncedContact(
    actor: AuthenticatedUser,
    dto: CreateEntityFromXeroSyncedContactDto,
  ) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);

    console.log("Xero Contact Data", dto.syncedRecordId.trim(), clientId);

    const row = await this.prisma.syncedExternalRecord.findFirst({
      where: {
        clientId,
        provider: 'XERO',
        resourceType: 'Contacts',
        OR: [
          { id: dto.syncedRecordId.trim() },
          { externalId: dto.syncedRecordId.trim() },
        ],
      },
    });
    if (!row) {
      throw new NotFoundException('Synced Xero contact not found');
    }

    const mapped = mapJsonToXeroContactMapped(row.payload, row.externalId);
    if (!mapped?.contactId) {
      throw new BadRequestException('Could not read contact data from this synced record');
    }

    const existing = await this.prisma.crmEntityV2.findFirst({
      where: { clientId, xeroContactId: mapped.contactId },
      select: { id: true, entityName: true },
    });
    if (existing) {
      return {
        entityId: existing.id,
        entityName: existing.entityName,
        xeroContactId: mapped.contactId,
        alreadyLinked: true as const,
      };
    }

    await this.planLimits.assertCanCreateEntity(clientId);
    await this.planLimits.assertCanCreateContact(clientId);

    const { firstName, lastName, contactEmail } = this.splitXeroContactNames(mapped);
    const entityLabel = mapped.name.trim() || 'Xero contact';

    return this.prisma.$transaction(async (tx) => {
      const entity = await tx.crmEntityV2.create({
        data: {
          clientId,
          createdById: actor.userId,
          tenantId: clientId,
          entityName: entityLabel,
          entityType: 'COMPANY',
          companyCategory: 'Imported from Xero',
          email: mapped.email?.trim() || null,
          phone: mapped.phone?.trim() || null,
          currency: 'AUD',
          status: 'ACTIVE',
          description: `Created from Xero contact ${mapped.contactId}.`,
          xeroContactId: mapped.contactId,
        },
      });

      await tx.crmContactV2.create({
        data: {
          clientId,
          entityId: entity.id,
          createdById: actor.userId,
          firstName,
          lastName,
          email: contactEmail,
          phone: mapped.phone?.trim() ?? '',
          role: 'Other',
          isPrimaryContact: true,
          hasPortalAccess: false,
        },
      });

      return {
        entityId: entity.id,
        entityName: entity.entityName,
        xeroContactId: mapped.contactId,
        alreadyLinked: false as const,
      };
    });
  }

  async createEntityFromMyobSyncedContact(
    actor: AuthenticatedUser,
    dto: CreateEntityFromMyobSyncedContactDto,
  ) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);

    const row = await this.prisma.syncedExternalRecord.findFirst({
      where: {
        id: dto.syncedRecordId.trim(),
        clientId,
        provider: 'MYOB',
        resourceType: 'Customers',
      },
    });
    if (!row) {
      throw new NotFoundException('Synced MYOB customer not found');
    }

    const mapped = mapJsonToMyobCustomerMapped(row.payload, row.externalId);
    if (!mapped?.uid) {
      throw new BadRequestException('Could not read customer data from this synced record');
    }

    const existing = await this.prisma.crmEntityV2.findFirst({
      where: { clientId, myobCustomerId: mapped.uid },
      select: { id: true, entityName: true },
    });
    if (existing) {
      return {
        entityId: existing.id,
        entityName: existing.entityName,
        myobCustomerId: mapped.uid,
        alreadyLinked: true as const,
      };
    }

    await this.planLimits.assertCanCreateEntity(clientId);
    await this.planLimits.assertCanCreateContact(clientId);

    const blank = '-';
    const displayName =
      mapped.companyName?.trim() ||
      [mapped.firstName, mapped.lastName].filter(Boolean).join(' ').trim() ||
      mapped.displayId ||
      'MYOB customer';
    const firstName = mapped.firstName?.trim() || blank;
    const lastName = mapped.lastName?.trim() || blank;

    return this.prisma.$transaction(async (tx) => {
      const entity = await tx.crmEntityV2.create({
        data: {
          clientId,
          createdById: actor.userId,
          tenantId: clientId,
          entityName: displayName,
          entityType: 'COMPANY',
          companyCategory: 'Imported from MYOB',
          email: mapped.email?.trim() || null,
          phone: mapped.phone?.trim() || null,
          currency: 'AUD',
          status: 'ACTIVE',
          description: `Created from MYOB customer ${mapped.uid}.`,
          myobCustomerId: mapped.uid,
        },
      });

      await tx.crmContactV2.create({
        data: {
          clientId,
          entityId: entity.id,
          createdById: actor.userId,
          firstName,
          lastName,
          email: mapped.email?.trim() ?? '',
          phone: mapped.phone?.trim() ?? '',
          role: 'Other',
          isPrimaryContact: true,
          hasPortalAccess: false,
        },
      });

      return {
        entityId: entity.id,
        entityName: entity.entityName,
        myobCustomerId: mapped.uid,
        alreadyLinked: false as const,
      };
    });
  }

  async createEntityFromQuickbooksSyncedContact(
    actor: AuthenticatedUser,
    dto: CreateEntityFromQuickbooksSyncedContactDto,
  ) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);

    const row = await this.prisma.syncedExternalRecord.findFirst({
      where: {
        clientId,
        provider: 'QUICKBOOKS',
        resourceType: 'Customer',
        OR: [
          { id: dto.syncedRecordId },
          { externalId: dto.syncedRecordId }
        ]
      }
    });
    if (!row) {
      throw new NotFoundException('Synced QuickBooks customer not found');
    }

    const mapped = mapJsonToQuickbooksCustomer(row.payload, row.externalId);
    if (!mapped?.id) {
      throw new BadRequestException('Could not read customer data from this synced record');
    }

    const existing = await this.prisma.crmEntityV2.findFirst({
      where: { clientId, quickbooksCustomerId: mapped.id },
      select: { id: true, entityName: true },
    });
    if (existing) {
      return {
        entityId: existing.id,
        entityName: existing.entityName,
        quickbooksCustomerId: mapped.id,
        alreadyLinked: true as const,
      };
    }

    await this.planLimits.assertCanCreateEntity(clientId);
    await this.planLimits.assertCanCreateContact(clientId);

    const blank = '-';
    const displayName =
      mapped.companyName?.trim() ||
      mapped.displayName?.trim() ||
      [mapped.givenName, mapped.familyName].filter(Boolean).join(' ').trim() ||
      'QuickBooks customer';
    const firstName = mapped.givenName?.trim() || blank;
    const lastName = mapped.familyName?.trim() || blank;

    return this.prisma.$transaction(async (tx) => {
      const entity = await tx.crmEntityV2.create({
        data: {
          clientId,
          createdById: actor.userId,
          tenantId: clientId,
          entityName: displayName,
          entityType: 'COMPANY',
          companyCategory: 'Imported from QuickBooks',
          email: mapped.email?.trim() || null,
          currency: 'AUD',
          status: 'ACTIVE',
          description: `Created from QuickBooks customer ${mapped.id}.`,
          quickbooksCustomerId: mapped.id,
        },
      });

      await tx.crmContactV2.create({
        data: {
          clientId,
          entityId: entity.id,
          createdById: actor.userId,
          firstName,
          lastName,
          email: mapped.email?.trim() ?? '',
          phone: '',
          role: 'Other',
          isPrimaryContact: true,
          hasPortalAccess: false,
        },
      });

      return {
        entityId: entity.id,
        entityName: entity.entityName,
        quickbooksCustomerId: mapped.id,
        alreadyLinked: false as const,
      };
    });
  }

  private async saveCustomFieldValues(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db: any,
    clientId: string,
    entityId: string | null,
    contactId: string | null,
    values?: Array<{ fieldId: string; valueString?: string; valueNumber?: number; valueBoolean?: boolean }>,
  ): Promise<void> {
    if (!values?.length) return;
    const rows = values.filter((v) => v.fieldId?.trim());
    if (!rows.length) return;
    await db.crmCustomFieldValueV2.createMany({
      data: rows.map((v) => ({
        clientId,
        fieldId: v.fieldId,
        entityId: entityId ?? undefined,
        contactId: contactId ?? undefined,
        valueString: v.valueString ?? null,
        valueNumber: v.valueNumber != null ? v.valueNumber : null,
        valueBoolean: v.valueBoolean ?? null,
      })),
      skipDuplicates: true,
    });
  }

  async addClientWizard(actor: AuthenticatedUser, dto: CreateAddClientWizardDto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const percentageTotal = dto.ownerships.reduce(
      (s, x) => s + (x.ownershipPercentage ?? 0),
      0,
    );
    if (percentageTotal > 100.0001) {
      throw new BadRequestException('Ownership percentage cannot exceed 100');
    }
    if (dto.entity.basEnabled && !dto.entity.basFrequency) {
      throw new BadRequestException('BAS frequency is required when BAS is enabled');
    }
    if (dto.entity.basEnabled && !dto.entity.basRegistrationDate) {
      throw new BadRequestException('BAS registration date is required when BAS is enabled');
    }
    if (dto.entity.payrollEnabled && (!dto.entity.payrollState || !dto.entity.payrollNumber)) {
      throw new BadRequestException('Payroll state and number are required when payroll is enabled');
    }
    if (
      dto.entity.workcoverEnabled &&
      (!dto.entity.workcoverState || !dto.entity.workcoverPolicyNumber)
    ) {
      throw new BadRequestException(
        'WorkCover state and policy number are required when WorkCover is enabled',
      );
    }
    if (dto.entity.financialYearStart && dto.entity.financialYearEnd) {
      const start = new Date(dto.entity.financialYearStart);
      const end = new Date(dto.entity.financialYearEnd);
      if (start >= end) {
        throw new BadRequestException('Financial year end must be after start');
      }
    }

    const entityTypeMap: Record<EntityTypeInput, any> = {
      [EntityTypeInput.Company]: 'COMPANY',
      [EntityTypeInput.Individual]: 'INDIVIDUAL',
      [EntityTypeInput.SoleTrader]: 'SOLE_TRADER',
      [EntityTypeInput.Partnership]: 'PARTNERSHIP',
      [EntityTypeInput.Trust]: 'TRUST',
      [EntityTypeInput.SuperannuationFund]: 'SUPERANNUATION_FUND',
      [EntityTypeInput.Association]: 'ASSOCIATION',
      [EntityTypeInput.GovernmentEntity]: 'GOVERNMENT_ENTITY',
      [EntityTypeInput.JointVenture]: 'JOINT_VENTURE',
    };
    const statusMap: Record<EntityStatusInput, 'ACTIVE' | 'INACTIVE'> = {
      [EntityStatusInput.Active]: 'ACTIVE',
      [EntityStatusInput.Inactive]: 'INACTIVE',
    };
    const basFreqMap: Record<BasFrequencyInput, 'MONTHLY' | 'QUARTERLY' | 'ANNUALLY'> = {
      [BasFrequencyInput.Monthly]: 'MONTHLY',
      [BasFrequencyInput.Quarterly]: 'QUARTERLY',
      [BasFrequencyInput.Yearly]: 'ANNUALLY',
    };

    const resolvedEntityKind = entityTypeMap[dto.entity.entityType];
    if (resolvedEntityKind === 'INDIVIDUAL' && dto.contacts.length > 1) {
      throw new BadRequestException('Individual entities may only have one linked contact');
    }

    let contactsToCreate = dto.contacts.length;
    if (resolvedEntityKind === 'INDIVIDUAL' && contactsToCreate === 0) {
      contactsToCreate = 1;
    }
    await this.planLimits.assertCanCreateEntity(clientId);
    if (contactsToCreate > 0) {
      await this.planLimits.assertCanCreateContact(clientId, contactsToCreate);
    }

    const parentIdRaw = dto.entity.parentEntityId?.trim();
    if (parentIdRaw) {
      const parentOk = await this.prisma.crmEntityV2.findFirst({
        where: { id: parentIdRaw, clientId },
        select: { id: true },
      });
      if (!parentOk) {
        throw new BadRequestException(
          'Parent entity not found or does not belong to this workspace',
        );
      }
    }

    let contactsPayload = dto.contacts;
    if (resolvedEntityKind === 'INDIVIDUAL' && dto.contacts.length === 0) {
      const parts = dto.entity.entityName.trim().split(/\s+/).filter(Boolean);
      const firstName = parts[0] ?? 'Individual';
      const lastName = parts.length > 1 ? parts.slice(1).join(' ') : '—';
      contactsPayload = [
        {
          firstName,
          lastName,
          email: dto.entity.email.trim(),
          phone: dto.entity.phone?.trim() ?? '',
          role: ContactRoleInput.Other,
          tfn: dto.entity.tfn,
          isPrimaryContact: true,
          hasPortalAccess: false,
        },
      ];
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const entity = await tx.crmEntityV2.create({
        data: {
          clientId,
          createdById: actor.userId,
          entityName: dto.entity.entityName.trim(),
          tradingName: dto.entity.tradingName?.trim(),
          imageUrl: dto.entity.imageUrl?.trim() || null,
          entityType: resolvedEntityKind,
          companyCategory: dto.entity.companyCategory.trim(),
          email: dto.entity.email.trim(),
          phone: dto.entity.phone?.trim(),
          currency: dto.entity.currency?.trim() || 'AUD',
          description: dto.entity.description?.trim(),
          status: dto.entity.status ? statusMap[dto.entity.status] : 'ACTIVE',
          abn: dto.entity.abn?.trim(),
          acn: dto.entity.acn?.trim(),
          tfn: dto.entity.tfn?.trim(),
          ausKey: dto.entity.ausKey?.trim(),
          trustSubType: dto.entity.trustSubType ?? undefined,
          notes: dto.entity.notes?.trim(),
          hourlyRate:
            dto.entity.hourlyRate != null && !Number.isNaN(Number(dto.entity.hourlyRate))
              ? new Prisma.Decimal(dto.entity.hourlyRate)
              : undefined,
          clientAlert: dto.entity.clientAlert?.trim(),
          payg: dto.entity.payg?.trim(),
          incorporationDate: dto.entity.incorporationDate
            ? new Date(dto.entity.incorporationDate)
            : undefined,
          street: dto.entity.street?.trim(),
          suburb: dto.entity.suburb?.trim(),
          state: dto.entity.state?.trim(),
          postcode: dto.entity.postcode?.trim(),
          country: dto.entity.country?.trim() || 'Australia',
          financialYearStart: dto.entity.financialYearStart
            ? new Date(dto.entity.financialYearStart)
            : undefined,
          financialYearEnd: dto.entity.financialYearEnd
            ? new Date(dto.entity.financialYearEnd)
            : undefined,
          financialYearType:
            dto.entity.financialYearType?.trim() || 'Standard (1 Jul – 30 Jun)',
          bankName: dto.entity.bankName?.trim(),
          accountName: dto.entity.accountName?.trim(),
          bsb: dto.entity.bsb?.trim(),
          accountNumber: dto.entity.accountNumber?.trim(),
          basEnabled: dto.entity.basEnabled ?? false,
          basFrequency: dto.entity.basFrequency
            ? basFreqMap[dto.entity.basFrequency]
            : undefined,
          basRegistrationDate: dto.entity.basRegistrationDate
            ? new Date(dto.entity.basRegistrationDate)
            : undefined,
          asicRegistrationDate: dto.entity.asicRegistrationDate
            ? new Date(dto.entity.asicRegistrationDate)
            : undefined,
          asicLastRenewalDate: dto.entity.asicLastRenewalDate
            ? new Date(dto.entity.asicLastRenewalDate)
            : undefined,
          asicNextRenewalDate: dto.entity.asicNextRenewalDate
            ? new Date(dto.entity.asicNextRenewalDate)
            : undefined,
          asicRenewalDate: dto.entity.asicNextRenewalDate
            ? new Date(dto.entity.asicNextRenewalDate)
            : undefined,
          payrollEnabled: dto.entity.payrollEnabled ?? false,
          payrollState: dto.entity.payrollState?.trim(),
          payrollNumber: dto.entity.payrollNumber?.trim(),
          workcoverEnabled: dto.entity.workcoverEnabled ?? false,
          workcoverState: dto.entity.workcoverState?.trim(),
          workcoverPolicyNumber: dto.entity.workcoverPolicyNumber?.trim(),
          payrollTaxState: dto.entity.payrollEnabled
            ? this.normalizeAuState(dto.entity.payrollState)
            : undefined,
          payrollTaxNumber: dto.entity.payrollEnabled
            ? dto.entity.payrollNumber?.trim()
            : undefined,
          workCoverState: dto.entity.workcoverEnabled
            ? this.normalizeAuState(dto.entity.workcoverState)
            : undefined,
          workCoverPolicyNumber: dto.entity.workcoverEnabled
            ? dto.entity.workcoverPolicyNumber?.trim()
            : undefined,
          shareClass: dto.entity.shareClass?.trim() || 'Ordinary',
          totalShares: dto.entity.totalShares ?? 100,
          paidUpValue:
            dto.entity.paidUpValue !== undefined
              ? new Prisma.Decimal(dto.entity.paidUpValue)
              : new Prisma.Decimal(1),
          parentEntityId: parentIdRaw || undefined,
          tenantId: clientId,
        } as any,
      });

      if (dto.entity.customFieldValues?.length) {
        await this.saveCustomFieldValues(tx, clientId, entity.id, null, dto.entity.customFieldValues);
      }

      const contacts = await Promise.all(
        contactsPayload.map(async (contact) => {
          const portalHash =
            contact.hasPortalAccess && contact.portalPassword
              ? await hash(contact.portalPassword, 10)
              : null;
          const row = await tx.crmContactV2.create({
            data: {
              clientId,
              entityId: entity.id,
              createdById: actor.userId,
              firstName: contact.firstName.trim(),
              lastName: contact.lastName.trim(),
              email: contact.email.trim(),
              phone: contact.phone.trim(),
              role: contact.role,
              tfn: contact.tfn?.trim(),
              din: contact.din?.trim(),
              notes: contact.notes?.trim(),
              isPrimaryContact: contact.isPrimaryContact ?? false,
              hasPortalAccess: contact.hasPortalAccess ?? false,
              portalPassword: portalHash,
            },
          });
          if (contact.hasPortalAccess && portalHash && contact.email.trim()) {
            await this.syncPortalLoginUser(tx, {
              clientId,
              email: contact.email.trim(),
              passwordHash: portalHash,
              hasPortalAccess: true,
            });
          }
          return row;
        }),
      );

      const resolveOwnerContactId = (ownerId: string): string | null => {
        const prefix = 'new:';
        if (ownerId.startsWith(prefix)) {
          const idx = Number.parseInt(ownerId.slice(prefix.length), 10);
          if (!Number.isNaN(idx) && contacts[idx]) return contacts[idx].id;
          return null;
        }
        return ownerId;
      };

      for (const owner of dto.ownerships) {
        const resolvedContactId =
          owner.ownerType === 'CONTACT' ? resolveOwnerContactId(owner.ownerId) : null;
        if (owner.ownerType === 'CONTACT' && owner.ownerId?.startsWith('new:') && !resolvedContactId) {
          continue;
        }
        await tx.crmOwnershipV2.create({
          data: {
            clientId,
            entityId: entity.id,
            ownerType: owner.ownerType,
            ownerContactId: owner.ownerType === 'CONTACT' ? resolvedContactId : null,
            ownerEntityId: owner.ownerType === 'ENTITY' ? owner.ownerId : null,
            percentage:
              owner.ownershipPercentage !== undefined
                ? new Prisma.Decimal(owner.ownershipPercentage)
                : null,
            ownershipPercentage:
              owner.ownershipPercentage !== undefined
                ? new Prisma.Decimal(owner.ownershipPercentage)
                : null,
            shares: owner.shares,
            shareClass: owner.shareClass?.trim(),
          },
        });
      }

      await this.complianceLodgement.seedLodgementsForEntity(
        clientId,
        {
          id: entity.id,
          entityType: entity.entityType,
          basEnabled: entity.basEnabled,
          basFrequency: entity.basFrequency ?? null,
          payrollEnabled: entity.payrollEnabled,
          payrollState: entity.payrollState ?? null,
          workcoverEnabled: entity.workcoverEnabled,
          workcoverState: entity.workcoverState ?? null,
          abn: entity.abn ?? null,
          acn: entity.acn ?? null,
          tfn: entity.tfn ?? null,
        },
        tx,
      );

      return { entity, contactsCount: contacts.length, ownershipCount: dto.ownerships.length };
    });

    void this.workflowAutomation.handleClientAdded(actor, {
      entityId: result.entity.id,
      entityName: result.entity.entityName,
      entityType: result.entity.entityType,
      status: result.entity.status,
    });

    return result;
  }

  async listEntities(actor: AuthenticatedUser, query: ListCrmV2EntitiesDto) {
    const clientId = this.requireClient(actor);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const normalizedStatus =
      query.status === 'Active'
        ? 'ACTIVE'
        : query.status === 'Inactive'
          ? 'INACTIVE'
          : query.status;
    const where: Prisma.CrmEntityV2WhereInput = {
      clientId,
      ...(normalizedStatus ? { status: normalizedStatus } : {}),
      ...(query.q
        ? {
          OR: [
            { entityName: { contains: query.q, mode: 'insensitive' } },
            { tradingName: { contains: query.q, mode: 'insensitive' } },
            { abn: { contains: query.q, mode: 'insensitive' } },
          ],
        }
        : {}),
    };

    if (actor.role === UserRole.CLIENT) {
      const kind = await resolveTenantMemberKind(actor, this.prisma);
      if (kind === TenantMemberKind.CLIENT_PORTAL) {
        const allowedIds = await this.getAllowedEntityIdsForContact(clientId, actor.email);
        if (allowedIds.size === 0) {
          return { rows: [], total: 0, page, pageSize };
        }
        where.id = { in: Array.from(allowedIds) };
      }
    }

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.crmEntityV2.findMany({
        where,
        include: {
          contacts: true,
          ownerships: true,
          tagsRelation: {
            include: {
              tag: true,
            },
          },
        },
        orderBy: { updatedAt: query.sortOrder ?? 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.crmEntityV2.count({ where }),
    ]);
    const protectedEntityFields = await this.getProtectedFieldSet(clientId, 'ENTITY');
    const protectedContactFields = await this.getProtectedFieldSet(clientId, 'CONTACT');
    const maskedRows = rows.map((row) => ({
      ...row,
      tags: (row as any).tagsRelation,
      tfn: protectedEntityFields.has('tfn') ? this.applyMask(row.tfn) : row.tfn,
      accountNumber: protectedEntityFields.has('accountNumber')
        ? this.applyMask(row.accountNumber)
        : row.accountNumber,
      ausKey: protectedEntityFields.has('ausKey') ? this.applyMask(row.ausKey) : row.ausKey,
      contacts: row.contacts.map((c) => {
        const { portalPassword: _pw, ...safe } = c;
        return {
          ...safe,
          tfn: protectedContactFields.has('tfn') ? this.applyMask(c.tfn) : c.tfn,
          din: protectedContactFields.has('din') ? this.applyMask(c.din) : c.din,
        };
      }),
    }));
    return { rows: maskedRows, total, page, pageSize };
  }

  /**
   * Sums from synced Xero **Invoices** where the invoice contact matches the entity's `xeroContactId`.
   * Staff only. Requires invoice sync in Integrations; no Xero link → `linked: false`.
   */
  async getEntityBillingSummary(actor: AuthenticatedUser, entityId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const entity = await this.prisma.crmEntityV2.findFirst({
      where: { id: entityId, clientId },
      select: {
        id: true,
        entityName: true,
        currency: true,
        xeroContactId: true,
      },
    });
    if (!entity) throw new NotFoundException('Entity not found');

    const xeroCid = entity.xeroContactId?.trim();
    if (!xeroCid) {
      return {
        linked: false as const,
        currency: entity.currency ?? 'AUD',
        billedYtd: null as number | null,
        billedLifetime: null as number | null,
        unpaidTotal: null as number | null,
        matchedInvoiceCount: 0,
        message:
          'Link this entity to a Xero contact (e.g. import from Marketplace) to aggregate sales invoices.',
      };
    }

    const rows = await this.prisma.syncedExternalRecord.findMany({
      where: {
        clientId,
        provider: IntegrationProvider.XERO,
        resourceType: 'Invoices',
      },
      select: { externalId: true, payload: true },
    });

    const cid = xeroCid.toLowerCase();
    const y = new Date().getUTCFullYear();
    let billedYtd = 0;
    let billedLifetime = 0;
    let unpaidTotal = 0;
    let matchedInvoiceCount = 0;

    for (const row of rows) {
      const m = mapJsonToXeroInvoiceMapped(row.payload, row.externalId);
      if (!m || m.type !== 'ACCREC') continue;
      const invCid = m.contact?.contactId?.trim().toLowerCase();
      if (!invCid || invCid !== cid) continue;
      if (m.status === 'VOID' || m.status === 'DELETED') continue;

      matchedInvoiceCount += 1;
      const total = Number(m.total ?? 0);
      billedLifetime += total;

      if (m.date) {
        const d = new Date(m.date);
        if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() === y) {
          billedYtd += total;
        }
      }

      unpaidTotal += Number(m.amountDue ?? 0);
    }

    return {
      linked: true as const,
      currency: entity.currency ?? 'AUD',
      billedYtd,
      billedLifetime,
      unpaidTotal,
      matchedInvoiceCount,
      message: null as string | null,
    };
  }

  async getHierarchy(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    const entityWhere: Prisma.CrmEntityV2WhereInput = { clientId };
    const ownershipWhere: Prisma.CrmOwnershipV2WhereInput = { clientId };

    // CLIENT_PORTAL: scope the entire hierarchy to the user's allowed entities
    // so the org chart does not leak the rest of the tenant's client roster.
    if (actor.role === UserRole.CLIENT) {
      const kind = await resolveTenantMemberKind(actor, this.prisma);
      if (kind === TenantMemberKind.CLIENT_PORTAL) {
        const allowedIds = await this.getAllowedEntityIdsForContact(
          clientId,
          actor.email,
        );
        if (allowedIds.size === 0) {
          return { entities: [], ownerships: [], tree: [], engagements: [] };
        }
        const ids = Array.from(allowedIds);
        entityWhere.id = { in: ids };
        ownershipWhere.entityId = { in: ids };
      }
    }

    const entities = await this.prisma.crmEntityV2.findMany({
      where: entityWhere,
      select: {
        id: true,
        entityName: true,
        entityType: true,
        status: true,
        parentEntityId: true,
        abn: true,
        contacts: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            isPrimaryContact: true,
            role: true,
            email: true,
          },
          take: 24,
        },
      },
      orderBy: { entityName: 'asc' },
    });
    const ownerships = await this.prisma.crmOwnershipV2.findMany({
      where: ownershipWhere,
      select: {
        id: true,
        entityId: true,
        ownerEntityId: true,
        ownerContactId: true,
        percentage: true,
        shares: true,
        ownerContact: { select: { id: true, firstName: true, lastName: true } },
        ownerEntity: { select: { id: true, entityName: true } },
      },
    });
    const entityMap = new Map(
      entities.map((e) => [e.id, { ...e, children: [] as unknown[] }]),
    );
    const roots: Array<Record<string, unknown>> = [];
    for (const entity of entities) {
      const node = entityMap.get(entity.id)!;
      if (!entity.parentEntityId || !entityMap.has(entity.parentEntityId)) {
        roots.push(node);
      } else {
        const parent = entityMap.get(entity.parentEntityId)! as { children: unknown[] };
        parent.children.push(node);
      }
    }
    const visited = new Set<string>();
    const pruneCycles = (node: { id: string; children: unknown[] }) => {
      if (visited.has(node.id)) {
        node.children = [];
        return;
      }
      visited.add(node.id);
      for (const child of node.children as Array<{ id: string; children: unknown[] }>) {
        pruneCycles(child);
      }
      visited.delete(node.id);
    };
    for (const root of roots as Array<{ id: string; children: unknown[] }>) pruneCycles(root);

    const entityIdList = entities.map((e) => e.id);
    const engagements =
      entityIdList.length === 0
        ? []
        : await this.prisma.engagementService.findMany({
          where: { clientId, entityId: { in: entityIdList } },
          select: {
            id: true,
            entityId: true,
            status: true,
            packageId: true,
            package: { select: { id: true, name: true } },
            lines: {
              take: 4,
              select: {
                customServiceName: true,
                catalogueItem: { select: { name: true } },
              },
            },
          },
          orderBy: { updatedAt: 'desc' },
          take: 200,
        });

    return { entities, ownerships, tree: roots, engagements };
  }

  async getEntityDetail(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    if (actor.role === UserRole.CLIENT && actor.memberKind === 'CLIENT_PORTAL') {
      const allowedIds = await this.getAllowedEntityIdsForContact(clientId, actor.email);
      if (!allowedIds.has(id)) {
        throw new ForbiddenException('Not allowed to access this entity');
      }
    }
    const entity = await this.prisma.crmEntityV2.findFirst({
      where: { id, clientId },
      include: {
        customFieldValues: { include: { field: true } },
        tagsRelation: {
          include: {
            tag: true,
          },
        },
        contacts: {
          include: {
            customFieldValues: { include: { field: true } },
          },
        },
        ownerships: {
          include: {
            ownerContact: true,
            ownerEntity: { select: { id: true, entityName: true } },
          },
        },
      },
    });
    if (!entity) throw new NotFoundException('Entity not found');
    const protectedEntityFields = await this.getProtectedFieldSet(clientId, 'ENTITY');
    const protectedContactFields = await this.getProtectedFieldSet(clientId, 'CONTACT');

    const {
      customFieldValues: entityCustomRaw,
      contacts: rawContacts,
      ...entityRest
    } = entity;

    return {
      ...entityRest,
      tags: (entityRest as any).tagsRelation,
      customFieldValues: (entityCustomRaw ?? []).map((v) => this.serializeCustomFieldValueForDetail(v)),
      tfn: protectedEntityFields.has('tfn') ? this.applyMask(entity.tfn) : entity.tfn,
      accountNumber: protectedEntityFields.has('accountNumber')
        ? this.applyMask(entity.accountNumber)
        : entity.accountNumber,
      ausKey: protectedEntityFields.has('ausKey') ? this.applyMask(entity.ausKey) : entity.ausKey,
      protectionMeta: {
        entityKeys: Array.from(protectedEntityFields),
        contactKeys: Array.from(protectedContactFields),
      },
      contacts: rawContacts.map((c) => {
        const { customFieldValues: contactCustomRaw, ...cRest } = c;
        return {
          ...cRest,
          tfn: protectedContactFields.has('tfn') ? this.applyMask(c.tfn) : c.tfn,
          din: protectedContactFields.has('din') ? this.applyMask(c.din) : c.din,
          customFieldValues: (contactCustomRaw ?? []).map((v) =>
            this.serializeCustomFieldValueForDetail(v),
          ),
        };
      }),
    };
  }

  /**
   * Full contact row + all CRM memberships for the same email (relationship viewer).
   * Staff-only; used from CRM Contacts tab.
   */
  async getContactProfile(actor: AuthenticatedUser, contactId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const protectedContactFields = await this.getProtectedFieldSet(clientId, 'CONTACT');

    const anchor = await this.prisma.crmContactV2.findFirst({
      where: { id: contactId, clientId },
      include: {
        entity: { select: { id: true, entityName: true, status: true, entityType: true } },
        tagsRelation: { include: { tag: true } },
      },
    });
    if (!anchor) throw new NotFoundException('Contact not found');

    const emailTrim = anchor.email?.trim() ?? '';
    const membershipWhere: Prisma.CrmContactV2WhereInput =
      emailTrim.length > 0
        ? {
          clientId,
          email: { equals: emailTrim, mode: 'insensitive' },
        }
        : { clientId, id: contactId };

    const rows = await this.prisma.crmContactV2.findMany({
      where: membershipWhere,
      include: {
        entity: { select: { id: true, entityName: true, status: true, entityType: true } },
        tagsRelation: { include: { tag: true } },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });

    const maskRow = (c: (typeof rows)[0]) => ({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      email: c.email,
      phone: c.phone,
      role: c.role,
      notes: c.notes,
      tfn: protectedContactFields.has('tfn') ? this.applyMask(c.tfn) : c.tfn,
      din: protectedContactFields.has('din') ? this.applyMask(c.din) : c.din,
      isPrimaryContact: c.isPrimaryContact,
      hasPortalAccess: c.hasPortalAccess,
      entityId: c.entityId,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      tags: c.tagsRelation,
      entity: c.entity
        ? {
          id: c.entity.id,
          entityName: c.entity.entityName,
          status: c.entity.status,
          entityType: c.entity.entityType,
        }
        : null,
    });

    return {
      memberships: rows.map((r) => ({
        ...maskRow(r),
        isAnchor: r.id === contactId,
      })),
    };
  }

  async listDirectoryContacts(actor: AuthenticatedUser) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const protectedContactFields = await this.getProtectedFieldSet(clientId, 'CONTACT');
    const rows = await this.prisma.crmContactV2.findMany({
      where: { clientId, entityId: null },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        role: true,
        tfn: true,
        din: true,
        notes: true,
        isPrimaryContact: true,
        hasPortalAccess: true,
        createdAt: true,
        updatedAt: true,
        tagsRelation: {
          select: {
            tag: true,
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });
    return rows.map((c) => ({
      ...c,
      tfn: protectedContactFields.has('tfn') ? this.applyMask(c.tfn) : c.tfn,
      din: protectedContactFields.has('din') ? this.applyMask(c.din) : c.din,
    }));
  }

  async createStandaloneContact(actor: AuthenticatedUser, dto: CreateCrmV2ContactDto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    await this.planLimits.assertCanCreateContact(clientId);
    if (dto.hasPortalAccess) {
      await this.planLimits.assertCanEnablePortalAccess(clientId);
    }
    const portalHash =
      dto.hasPortalAccess && dto.portalPassword ? await hash(dto.portalPassword, 10) : null;
    const created = await this.prisma.crmContactV2.create({
      data: {
        clientId,
        entityId: null,
        createdById: actor.userId,
        firstName: dto.firstName.trim(),
        lastName: dto.lastName?.trim() ?? '',
        email: dto.email?.trim() ?? '',
        phone: dto.phone?.trim() ?? '',
        role: dto.role?.trim() ?? 'Other',
        tfn: dto.tfn?.trim(),
        din: dto.din?.trim(),
        notes: dto.notes?.trim(),
        isPrimaryContact: dto.isPrimaryContact ?? false,
        hasPortalAccess: dto.hasPortalAccess ?? false,
        portalPassword: portalHash,
        imageUrl: dto.imageUrl?.trim() || null,
        contactStatus: dto.contactStatus?.trim() || null,
      },
    });
    if (dto.hasPortalAccess && portalHash && created.email.trim()) {
      await this.syncPortalLoginUser(this.prisma, {
        clientId,
        email: created.email,
        passwordHash: portalHash,
        hasPortalAccess: true,
      });
    }
    if (dto.customFieldValues?.length) {
      await this.saveCustomFieldValues(this.prisma, clientId, null, created.id, dto.customFieldValues);
    }
    return created;
  }

  async addEntityContact(actor: AuthenticatedUser, entityId: string, dto: CreateCrmV2ContactDto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const entity = await this.prisma.crmEntityV2.findFirst({
      where: { id: entityId, clientId },
      select: { id: true, entityType: true },
    });
    if (!entity) throw new NotFoundException('Entity not found');

    if (entity.entityType === 'INDIVIDUAL') {
      const existingContacts = await this.prisma.crmContactV2.count({
        where: { entityId, clientId },
      });
      if (existingContacts >= 1) {
        throw new BadRequestException(
          'Individual entities support only one contact. Edit or remove the existing contact.',
        );
      }
    }

    await this.planLimits.assertCanCreateContact(clientId);
    if (dto.hasPortalAccess) {
      await this.planLimits.assertCanEnablePortalAccess(clientId);
    }

    const portalHash =
      dto.hasPortalAccess && dto.portalPassword
        ? await hash(dto.portalPassword, 10)
        : null;
    const created = await this.prisma.crmContactV2.create({
      data: {
        clientId,
        entityId,
        createdById: actor.userId,
        firstName: dto.firstName.trim(),
        lastName: dto.lastName?.trim() ?? '',
        email: dto.email?.trim() ?? '',
        phone: dto.phone?.trim() ?? '',
        role: dto.role?.trim() ?? 'Other',
        tfn: dto.tfn?.trim(),
        din: dto.din?.trim(),
        notes: dto.notes?.trim(),
        isPrimaryContact: dto.isPrimaryContact ?? false,
        hasPortalAccess: dto.hasPortalAccess ?? false,
        portalPassword: portalHash,
        imageUrl: dto.imageUrl?.trim() || null,
        contactStatus: dto.contactStatus?.trim() || null,
      },
    });
    if (dto.hasPortalAccess && portalHash && created.email.trim()) {
      await this.syncPortalLoginUser(this.prisma, {
        clientId,
        email: created.email,
        passwordHash: portalHash,
        hasPortalAccess: true,
      });
    }
    if (dto.customFieldValues?.length) {
      await this.saveCustomFieldValues(this.prisma, clientId, null, created.id, dto.customFieldValues);
    }
    return created;
  }

  async updateContact(actor: AuthenticatedUser, contactId: string, dto: UpdateCrmV2ContactDto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmContactV2.findFirst({
      where: { id: contactId, clientId },
      select: {
        id: true,
        email: true,
        hasPortalAccess: true,
        entityId: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
      },
    });
    if (!existing) throw new NotFoundException('Contact not found');

    const data: Prisma.CrmContactV2UpdateInput = {};

    if (dto.entityId !== undefined) {
      if (dto.entityId === null) {
        data.entity = { disconnect: true };
      } else {
        const ent = await this.prisma.crmEntityV2.findFirst({
          where: { id: dto.entityId, clientId },
          select: { id: true, entityType: true },
        });
        if (!ent) throw new BadRequestException('Entity not found');
        if (ent.entityType === 'INDIVIDUAL') {
          const others = await this.prisma.crmContactV2.count({
            where: {
              entityId: ent.id,
              clientId,
              id: { not: contactId },
            },
          });
          if (others >= 1) {
            throw new BadRequestException(
              'Individual entities support only one contact. Remove or move the other contact first.',
            );
          }
        }
        data.entity = { connect: { id: dto.entityId } };
      }
    }
    if (dto.firstName !== undefined) data.firstName = dto.firstName.trim();
    if (dto.lastName !== undefined) data.lastName = dto.lastName?.trim() ?? '';
    if (dto.email !== undefined) data.email = dto.email?.trim() ?? '';
    if (dto.phone !== undefined) data.phone = dto.phone?.trim() ?? '';
    if (dto.role !== undefined) data.role = dto.role?.trim() ?? 'Other';
    if (dto.tfn !== undefined) data.tfn = dto.tfn?.trim() || null;
    if (dto.din !== undefined) data.din = dto.din?.trim() || null;
    if (dto.notes !== undefined) data.notes = dto.notes?.trim() || null;
    if (dto.isPrimaryContact !== undefined) data.isPrimaryContact = dto.isPrimaryContact;
    if (dto.hasPortalAccess !== undefined) data.hasPortalAccess = dto.hasPortalAccess;
    if (dto.imageUrl !== undefined) (data as Record<string, unknown>).imageUrl = dto.imageUrl?.trim() || null;
    if (dto.contactStatus !== undefined) (data as Record<string, unknown>).contactStatus = dto.contactStatus?.trim() || null;

    const nextPortalAccess =
      dto.hasPortalAccess !== undefined ? dto.hasPortalAccess : existing.hasPortalAccess;

    const enablingPortal =
      nextPortalAccess && !existing.hasPortalAccess;
    if (enablingPortal) {
      await this.planLimits.assertCanEnablePortalAccess(clientId);
    }

    if (dto.portalPassword !== undefined) {
      const raw = dto.portalPassword?.trim() ?? '';
      const looksHashed = /^\$2[aby]\$\d{2}\$/.test(raw);
      data.portalPassword =
        nextPortalAccess && raw
          ? looksHashed
            ? raw
            : await hash(raw, 10)
          : null;
    } else if (dto.hasPortalAccess === false) {
      data.portalPassword = null;
    }

    const updated = await this.prisma.crmContactV2.update({
      where: { id: contactId },
      data,
    });

    const oldNorm = existing.email.trim().toLowerCase();
    const newNorm = updated.email.trim().toLowerCase();
    if (oldNorm && newNorm && oldNorm !== newNorm) {
      const portalLogin = await this.prisma.user.findUnique({
        where: { email: oldNorm },
      });
      if (
        portalLogin?.clientId === clientId &&
        portalLogin.memberKind === TenantMemberKind.CLIENT_PORTAL
      ) {
        await this.prisma.user.update({
          where: { id: portalLogin.id },
          data: { email: newNorm },
        });
      }
    }

    if (
      updated.hasPortalAccess &&
      !updated.portalPassword &&
      !updated.email.trim()
    ) {
      throw new BadRequestException(
        'Portal access requires a contact email for sign-in.',
      );
    }

    if (updated.hasPortalAccess && !updated.portalPassword) {
      const priorLogin = await this.prisma.user.findFirst({
        where: {
          clientId,
          email: updated.email.trim().toLowerCase(),
          memberKind: TenantMemberKind.CLIENT_PORTAL,
          isActive: true,
        },
        select: { id: true },
      });
      if (!priorLogin) {
        throw new BadRequestException(
          'Set a portal password when enabling client portal access, or save a password and use Sync portal login on the entity.',
        );
      }
    }

    await this.syncPortalLoginUser(this.prisma, {
      clientId,
      email: updated.email,
      passwordHash: updated.portalPassword,
      hasPortalAccess: updated.hasPortalAccess,
    });

    await this.logFieldHistory(
      actor,
      clientId,
      CrmCustomFieldAttachToV2.CONTACT,
      contactId,
      existing,
      updated,
      ['firstName', 'lastName', 'email', 'phone', 'role'],
    );

    return updated;
  }

  async updateEntity(actor: AuthenticatedUser, entityId: string, dto: UpdateCrmV2EntityDto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmEntityV2.findFirst({
      where: { id: entityId, clientId },
    });
    if (!existing) throw new NotFoundException('Entity not found');
    const entityBefore = {
      entityName: existing.entityName,
      tradingName: existing.tradingName,
      abn: existing.abn,
      status: existing.status,
    };

    const entityTypeMap: Record<EntityTypeInput, any> = {
      [EntityTypeInput.Company]: 'COMPANY',
      [EntityTypeInput.Individual]: 'INDIVIDUAL',
      [EntityTypeInput.SoleTrader]: 'SOLE_TRADER',
      [EntityTypeInput.Partnership]: 'PARTNERSHIP',
      [EntityTypeInput.Trust]: 'TRUST',
      [EntityTypeInput.SuperannuationFund]: 'SUPERANNUATION_FUND',
      [EntityTypeInput.Association]: 'ASSOCIATION',
      [EntityTypeInput.GovernmentEntity]: 'GOVERNMENT_ENTITY',
      [EntityTypeInput.JointVenture]: 'JOINT_VENTURE',
    };
    const statusMap: Record<EntityStatusInput, 'ACTIVE' | 'INACTIVE'> = {
      [EntityStatusInput.Active]: 'ACTIVE',
      [EntityStatusInput.Inactive]: 'INACTIVE',
    };
    const basFreqMap: Record<BasFrequencyInput, 'MONTHLY' | 'QUARTERLY' | 'ANNUALLY'> = {
      [BasFrequencyInput.Monthly]: 'MONTHLY',
      [BasFrequencyInput.Quarterly]: 'QUARTERLY',
      [BasFrequencyInput.Yearly]: 'ANNUALLY',
    };

    if (dto.parentEntityId !== undefined && dto.parentEntityId === entityId) {
      throw new BadRequestException('Entity cannot be its own parent');
    }
    if (dto.parentEntityId) {
      const parent = await this.prisma.crmEntityV2.findFirst({
        where: { id: dto.parentEntityId, clientId },
        select: { id: true },
      });
      if (!parent) throw new BadRequestException('Parent entity not found');
    }

    const nextBasEnabled = dto.basEnabled !== undefined ? dto.basEnabled : existing.basEnabled;
    const nextBasFreq =
      dto.basFrequency !== undefined
        ? dto.basFrequency
          ? basFreqMap[dto.basFrequency]
          : null
        : existing.basFrequency;
    const nextBasReg =
      dto.basRegistrationDate !== undefined
        ? dto.basRegistrationDate
          ? new Date(dto.basRegistrationDate)
          : null
        : existing.basRegistrationDate;
    if (nextBasEnabled && (!nextBasFreq || !nextBasReg)) {
      throw new BadRequestException(
        'BAS frequency and registration date are required when BAS is enabled',
      );
    }

    const nextPayroll = dto.payrollEnabled !== undefined ? dto.payrollEnabled : existing.payrollEnabled;
    const nextPayrollState =
      dto.payrollState !== undefined ? dto.payrollState?.trim() : existing.payrollState;
    const nextPayrollNum =
      dto.payrollNumber !== undefined ? dto.payrollNumber?.trim() : existing.payrollNumber;
    if (nextPayroll && (!nextPayrollState || !nextPayrollNum)) {
      throw new BadRequestException('Payroll state and number are required when payroll is enabled');
    }

    const nextWc = dto.workcoverEnabled !== undefined ? dto.workcoverEnabled : existing.workcoverEnabled;
    const nextWcState = dto.workcoverState !== undefined ? dto.workcoverState?.trim() : existing.workcoverState;
    const nextWcPol =
      dto.workcoverPolicyNumber !== undefined
        ? dto.workcoverPolicyNumber?.trim()
        : existing.workcoverPolicyNumber;
    if (nextWc && (!nextWcState || !nextWcPol)) {
      throw new BadRequestException(
        'WorkCover state and policy number are required when WorkCover is enabled',
      );
    }

    const fyStart =
      dto.financialYearStart !== undefined
        ? dto.financialYearStart
          ? new Date(dto.financialYearStart)
          : null
        : existing.financialYearStart;
    const fyEnd =
      dto.financialYearEnd !== undefined
        ? dto.financialYearEnd
          ? new Date(dto.financialYearEnd)
          : null
        : existing.financialYearEnd;
    if (fyStart && fyEnd && fyStart >= fyEnd) {
      throw new BadRequestException('Financial year end must be after start');
    }

    const data: Prisma.CrmEntityV2UpdateInput = {};
    if (dto.entityName !== undefined) data.entityName = dto.entityName.trim();
    if (dto.tradingName !== undefined) data.tradingName = dto.tradingName.trim() || null;
    if (dto.imageUrl !== undefined) (data as Record<string, unknown>).imageUrl = dto.imageUrl.trim() || null;
    if (dto.companyCategory !== undefined) data.companyCategory = dto.companyCategory.trim() || null;
    if (dto.email !== undefined) data.email = dto.email.trim() || null;
    if (dto.phone !== undefined) data.phone = dto.phone.trim() || null;
    if (dto.currency !== undefined) data.currency = dto.currency.trim() || 'AUD';
    if (dto.description !== undefined) data.description = dto.description.trim() || null;
    if (dto.entityType !== undefined) data.entityType = entityTypeMap[dto.entityType];
    if (dto.status !== undefined) data.status = statusMap[dto.status];
    if (dto.abn !== undefined) data.abn = dto.abn.trim() || null;
    if (dto.acn !== undefined) data.acn = dto.acn.trim() || null;
    if (dto.tfn !== undefined) data.tfn = dto.tfn.trim() || null;
    if (dto.ausKey !== undefined) data.ausKey = dto.ausKey.trim() || null;
    if (dto.trustSubType !== undefined) data.trustSubType = dto.trustSubType ?? null;
    if (dto.notes !== undefined) data.notes = dto.notes.trim() || null;
    if (dto.hourlyRate !== undefined) {
      data.hourlyRate =
        dto.hourlyRate == null || Number.isNaN(Number(dto.hourlyRate))
          ? null
          : new Prisma.Decimal(dto.hourlyRate);
    }
    if (dto.clientAlert !== undefined) {
      data.clientAlert = dto.clientAlert.trim() || null;
    }
    if (dto.payg !== undefined) data.payg = dto.payg.trim() || null;
    if (dto.incorporationDate !== undefined) {
      data.incorporationDate = dto.incorporationDate ? new Date(dto.incorporationDate) : null;
    }
    if (dto.street !== undefined) data.street = dto.street.trim() || null;
    if (dto.suburb !== undefined) data.suburb = dto.suburb.trim() || null;
    if (dto.state !== undefined) data.state = dto.state.trim() || null;
    if (dto.postcode !== undefined) data.postcode = dto.postcode.trim() || null;
    if (dto.country !== undefined) data.country = dto.country.trim() || 'Australia';
    if (dto.financialYearType !== undefined) {
      data.financialYearType = dto.financialYearType.trim() || 'Standard (1 Jul – 30 Jun)';
    }
    if (dto.financialYearStart !== undefined) {
      data.financialYearStart = dto.financialYearStart ? new Date(dto.financialYearStart) : null;
    }
    if (dto.financialYearEnd !== undefined) {
      data.financialYearEnd = dto.financialYearEnd ? new Date(dto.financialYearEnd) : null;
    }
    if (dto.bankName !== undefined) data.bankName = dto.bankName.trim() || null;
    if (dto.accountName !== undefined) data.accountName = dto.accountName.trim() || null;
    if (dto.bsb !== undefined) data.bsb = dto.bsb.trim() || null;
    if (dto.accountNumber !== undefined) data.accountNumber = dto.accountNumber.trim() || null;
    if (dto.basEnabled !== undefined) data.basEnabled = dto.basEnabled;
    if (dto.basFrequency !== undefined) {
      data.basFrequency = dto.basFrequency ? basFreqMap[dto.basFrequency] : null;
    }
    if (dto.basRegistrationDate !== undefined) {
      data.basRegistrationDate = dto.basRegistrationDate
        ? new Date(dto.basRegistrationDate)
        : null;
    }
    if (dto.asicRegistrationDate !== undefined) {
      data.asicRegistrationDate = dto.asicRegistrationDate
        ? new Date(dto.asicRegistrationDate)
        : null;
    }
    if (dto.asicLastRenewalDate !== undefined) {
      data.asicLastRenewalDate = dto.asicLastRenewalDate
        ? new Date(dto.asicLastRenewalDate)
        : null;
    }
    if (dto.asicNextRenewalDate !== undefined) {
      const d = dto.asicNextRenewalDate ? new Date(dto.asicNextRenewalDate) : null;
      data.asicNextRenewalDate = d;
      data.asicRenewalDate = d;
    }
    if (dto.payrollEnabled !== undefined) data.payrollEnabled = dto.payrollEnabled;
    if (dto.payrollState !== undefined) data.payrollState = dto.payrollState.trim() || null;
    if (dto.payrollNumber !== undefined) data.payrollNumber = dto.payrollNumber.trim() || null;
    if (dto.workcoverEnabled !== undefined) data.workcoverEnabled = dto.workcoverEnabled;
    if (dto.workcoverState !== undefined) data.workcoverState = dto.workcoverState.trim() || null;
    if (dto.workcoverPolicyNumber !== undefined) {
      data.workcoverPolicyNumber = dto.workcoverPolicyNumber.trim() || null;
    }
    if (dto.shareClass !== undefined) data.shareClass = dto.shareClass.trim() || 'Ordinary';
    if (dto.totalShares !== undefined) data.totalShares = dto.totalShares;
    if (dto.paidUpValue !== undefined) data.paidUpValue = new Prisma.Decimal(dto.paidUpValue);
    if (dto.parentEntityId !== undefined) {
      const pid = dto.parentEntityId?.trim() || null;
      data.parentEntity = pid ? { connect: { id: pid } } : { disconnect: true };
    }

    const touchPayroll =
      dto.payrollEnabled !== undefined ||
      dto.payrollState !== undefined ||
      dto.payrollNumber !== undefined;
    if (touchPayroll) {
      if (nextPayroll) {
        data.payrollTaxState = this.normalizeAuState(nextPayrollState ?? undefined);
        data.payrollTaxNumber = nextPayrollNum?.trim() ?? null;
      } else {
        data.payrollTaxState = null;
        data.payrollTaxNumber = null;
      }
    }

    const touchWc =
      dto.workcoverEnabled !== undefined ||
      dto.workcoverState !== undefined ||
      dto.workcoverPolicyNumber !== undefined;
    if (touchWc) {
      if (nextWc) {
        data.workCoverState = this.normalizeAuState(nextWcState ?? undefined);
        data.workCoverPolicyNumber = nextWcPol?.trim() ?? null;
      } else {
        data.workCoverState = null;
        data.workCoverPolicyNumber = null;
      }
    }

    const nextEntityType =
      dto.entityType !== undefined ? entityTypeMap[dto.entityType] : existing.entityType;
    if (nextEntityType === 'INDIVIDUAL') {
      const contactCount = await this.prisma.crmContactV2.count({
        where: { clientId, entityId },
      });
      if (contactCount > 1) {
        throw new BadRequestException(
          'This entity has more than one contact. Remove extra contacts before setting type to Individual.',
        );
      }
    }

    const prevStatus = existing.status;
    const updated = await this.prisma.crmEntityV2.update({
      where: { id: entityId },
      data,
    });
    if (dto.status !== undefined && updated.status !== prevStatus) {
      void this.workflowAutomation.handleClientStatusChanged(actor, {
        entityId: updated.id,
        entityName: updated.entityName,
        entityType: updated.entityType,
        previousStatus: prevStatus,
        status: updated.status,
      });
    }
    await this.logFieldHistory(
      actor,
      clientId,
      CrmCustomFieldAttachToV2.ENTITY,
      entityId,
      entityBefore,
      {
        entityName: updated.entityName,
        tradingName: updated.tradingName,
        abn: updated.abn,
        status: updated.status,
      },
      ['entityName', 'tradingName', 'abn', 'status'],
    );
    return updated;
  }

  async uploadEntityImage(actor: AuthenticatedUser, entityId: string, file: Express.Multer.File) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    if (!file?.buffer?.length) {
      throw new BadRequestException('File is required');
    }
    if (file.mimetype && !file.mimetype.startsWith('image/')) {
      throw new BadRequestException('Only image files are allowed');
    }
    const existing = await this.prisma.crmEntityV2.findFirst({
      where: { id: entityId, clientId },
      select: { id: true, entityName: true },
    });
    if (!existing) throw new NotFoundException('Entity not found');
    const previousRows = await this.prisma.$queryRaw<Array<{ imageUrl: string | null }>>`
      SELECT "imageUrl" FROM "CrmEntityV2" WHERE "id" = ${entityId} AND "clientId" = ${clientId} LIMIT 1
    `;
    const previousImageUrl = previousRows[0]?.imageUrl ?? null;

    const uploaded = await this.storage.uploadBuffer({
      buffer: file.buffer,
      fileName: file.originalname,
      mimeType: file.mimetype || null,
      clientId,
      ownerUserId: actor.userId,
      resourceType: StoredAssetResourceType.GENERIC,
      resourceId: existing.id,
      metadata: { source: 'crm-entity-image-upload' },
      scope: 'crm-entity-images',
    });
    await this.prisma.$executeRaw`
      UPDATE "CrmEntityV2"
      SET "imageUrl" = ${uploaded.fileUrl}, "updatedAt" = NOW()
      WHERE "id" = ${existing.id} AND "clientId" = ${clientId}
    `;
    const updated = await this.prisma.crmEntityV2.findFirst({
      where: { id: existing.id, clientId },
    });
    await this.storage.deactivateAssetByUrl(previousImageUrl);
    return { entity: { ...updated, imageUrl: uploaded.fileUrl }, imageUrl: uploaded.fileUrl };
  }

  async removeEntity(actor: AuthenticatedUser, entityId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.crmEntityV2.findFirst({
      where: { id: entityId, clientId },
      select: { id: true, entityName: true },
    });
    if (!existing) throw new NotFoundException('Entity not found');
    await this.prisma.crmEntityV2.delete({ where: { id: entityId } });
    return { ok: true, deletedId: entityId, deletedName: existing.entityName };
  }

  async removeContact(actor: AuthenticatedUser, contactId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const contact = await this.prisma.crmContactV2.findFirst({
      where: { id: contactId, clientId },
    });
    if (!contact) throw new NotFoundException('Contact not found');
    await this.prisma.crmContactV2.delete({ where: { id: contactId } });
    return { ok: true, deletedId: contactId };
  }

  async addOwnership(
    actor: AuthenticatedUser,
    entityId: string,
    body: { ownerType: string; ownerContactId?: string; ownerEntityId?: string; percentage?: number; shares?: number; shareClass?: string },
  ) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const entity = await this.prisma.crmEntityV2.findFirst({ where: { id: entityId, clientId } });
    if (!entity) throw new NotFoundException('Entity not found');
    const ownership = await this.prisma.crmOwnershipV2.create({
      data: {
        clientId,
        entityId,
        ownerType: body.ownerType as any,
        ownerContactId: body.ownerContactId ?? null,
        ownerEntityId: body.ownerEntityId ?? null,
        percentage: body.percentage != null ? new Prisma.Decimal(body.percentage) : null,
        ownershipPercentage: body.percentage != null ? new Prisma.Decimal(body.percentage) : null,
        shares: body.shares ?? null,
        shareClass: body.shareClass ?? null,
      },
    });
    return { ok: true, ownership };
  }

  async removeOwnership(actor: AuthenticatedUser, ownershipId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    const row = await this.prisma.crmOwnershipV2.findFirst({ where: { id: ownershipId, clientId } });
    if (!row) throw new NotFoundException('Ownership record not found');
    await this.prisma.crmOwnershipV2.delete({ where: { id: ownershipId } });
    return { ok: true, deletedId: ownershipId };
  }

  async convertLeadToClient(actor: AuthenticatedUser, leadId: string) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw(
        Prisma.sql`SELECT 1 FROM "CrmLead" WHERE id = ${leadId} AND "clientId" = ${clientId} FOR UPDATE`,
      );

      const lead = await tx.crmLead.findFirst({
        where: { id: leadId, clientId },
      });
      if (!lead) throw new NotFoundException('Lead not found');

      const existingClientRecord = await tx.crmClientRecordV2.findFirst({
        where: { clientId, convertedFromLeadId: leadId },
        select: {
          id: true,
          clientName: true,
          clientType: true,
          clientStatus: true,
          createdAt: true,
        },
      });
      if (existingClientRecord) {
        if (lead.status !== 'CLOSED_WON') {
          await tx.crmLead.update({
            where: { id: leadId },
            data: { status: 'CLOSED_WON' },
          });
        }
        return {
          ok: true as const,
          clientRecord: existingClientRecord,
          entity: null,
          idempotent: true as const,
        };
      }

      /** Legacy: lead was converted before client records — keep returning the linked entity only. */
      if (lead.convertedToEntityId) {
        const linked = await tx.crmEntityV2.findFirst({
          where: { id: lead.convertedToEntityId, clientId },
        });
        if (linked) {
          if (lead.status !== 'CLOSED_WON') {
            await tx.crmLead.update({
              where: { id: leadId },
              data: { status: 'CLOSED_WON' },
            });
          }
          return { ok: true as const, entity: linked, clientRecord: null, idempotent: true as const };
        }
      }

      const clientName =
        lead.companyName?.trim() ||
        `${lead.firstName ?? ''} ${lead.lastName ?? ''}`.trim() ||
        lead.title;
      const clientType = lead.companyName?.trim() ? 'Business Group' : 'Individual / Couple';

      let primaryContactId: string | null = null;
      if (lead.firstName?.trim() || lead.lastName?.trim() || lead.email?.trim()) {
        const createdContact = await tx.crmContactV2.create({
          data: {
            clientId,
            entityId: null,
            createdById: actor.userId,
            firstName: (lead.firstName?.trim() || 'Lead').slice(0, 200),
            lastName: lead.lastName?.trim() ?? '',
            email: lead.email?.trim() ?? '',
            phone: lead.phone?.trim() ?? '',
            role: 'Other',
            isPrimaryContact: true,
            hasPortalAccess: false,
          },
        });
        primaryContactId = createdContact.id;
      }

      const profile: Prisma.InputJsonValue = {
        internal: {
          source: 'lead_conversion',
          leadId,
          notes: lead.notes ?? undefined,
        },
      };

      const record = await tx.crmClientRecordV2.create({
        data: {
          clientId,
          createdById: actor.userId,
          clientName,
          clientType,
          clientStatus: 'Active',
          industry: lead.industry?.trim() || null,
          primaryContactId,
          convertedFromLeadId: leadId,
          conversionDate: new Date(),
          profile,
        },
        select: {
          id: true,
          clientName: true,
          clientType: true,
          clientStatus: true,
          createdAt: true,
        },
      });

      await tx.crmLead.update({
        where: { id: leadId },
        data: { status: 'CLOSED_WON' },
      });

      return {
        ok: true as const,
        clientRecord: record,
        entity: null,
        idempotent: false as const,
      };
    });
  }

  async abnLookup(actor: AuthenticatedUser, abn: string) {
    await assertNotClientPortal(actor, this.prisma);
    this.requireClient(actor);

    const cleanAbn = abn.replace(/\D/g, '');
    if (cleanAbn.length !== 11) {
      throw new BadRequestException('ABN must be exactly 11 digits');
    }

    const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
    const digits = cleanAbn.split('').map((x) => Number.parseInt(x, 10));
    digits[0] -= 1;
    const checksum = digits.reduce((sum, digit, index) => sum + digit * weights[index], 0);
    if (checksum % 89 !== 0) {
      throw new BadRequestException('ABN checksum is invalid');
    }

    /** Official ABR identifier (same value as SOAP `authenticationGuid`). Prefer this name in `.env`. */
    const authGuid =
      process.env.ABR_AUTHENTICATION_GUID?.trim() ||
      process.env.ABR_GUID?.trim();

    if (authGuid) {
      const xmlUrl = new URL(
        'https://abr.business.gov.au/abrxmlsearch/AbrXmlSearch.asmx/ABRSearchByABN',
      );
      xmlUrl.searchParams.set('searchString', cleanAbn);
      xmlUrl.searchParams.set('includeHistoricalDetails', 'y');
      xmlUrl.searchParams.set('authenticationGuid', authGuid);

      try {
        const xmlResponse = await fetch(xmlUrl.toString(), {
          headers: { Accept: 'application/xml,text/xml,*/*' },
          signal: AbortSignal.timeout(20_000),
        });
        if (xmlResponse.ok) {
          const xmlText = await xmlResponse.text();
          const parsed = parseAbrSearchByAbnXml(xmlText);
          if (parsed) {
            return {
              abn: parsed.abn,
              entityName: parsed.entityName,
              tradingName: parsed.tradingName,
              entityType: parsed.entityType,
              entityStatusCode: parsed.entityStatusCode,
              entityTypeCode: parsed.entityTypeCode,
              entityTypeDescription: parsed.entityTypeDescription,
              gstRegistered: parsed.gstRegistered,
              acn: parsed.acn,
              state: parsed.state ?? '',
              postcode: parsed.postcode ?? '',
              country: 'Australia',
              physicalAddresses: parsed.physicalAddresses,
              source: parsed.source,
            };
          }
        }
      } catch (e) {
        this.logger.warn(
          `ABR XML lookup failed for ${cleanAbn}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }

      const jsonUrl = new URL('https://abr.business.gov.au/json/AbnDetails.aspx');
      jsonUrl.searchParams.set('abn', cleanAbn);
      jsonUrl.searchParams.set('guid', authGuid);
      try {
        const response = await fetch(jsonUrl, {
          headers: { Accept: 'application/json,text/javascript,*/*' },
          signal: AbortSignal.timeout(20_000),
        });
        if (response.ok) {
          const text = await response.text();
          const jsonText = text.trim().startsWith('{')
            ? text.trim()
            : text.replace(/^[^(]*\(/, '').replace(/\);?\s*$/, '');
          const payload = JSON.parse(jsonText) as Record<string, unknown>;
          const entityName =
            String(payload.EntityName ?? payload.BusinessName ?? '').trim() ||
            String(payload.MainName ?? '').trim();
          if (entityName) {
            const entityTypeName = String(payload.EntityTypeName ?? '').toLowerCase();
            const acnRaw = String(
              payload.Acn ?? payload.ACN ?? payload.AustralianCompanyNumber ?? '',
            ).replace(/\D/g, '');
            const acn =
              acnRaw.length >= 9 ? acnRaw.slice(-9) : acnRaw || undefined;
            return {
              abn: cleanAbn,
              entityName,
              entityType: entityTypeName.includes('trust')
                ? 'Trust'
                : entityTypeName.includes('company')
                  ? 'Company'
                  : entityTypeName.includes('partnership')
                    ? 'Partnership'
                    : entityTypeName.includes('individual') ||
                      entityTypeName.includes('sole')
                      ? 'SoleTrader'
                      : 'Company',
              status: String(payload.EntityStatusCode ?? payload.AbnStatus ?? 'Active') || 'Active',
              gstRegistered: Boolean(payload.Gst),
              state: String(payload.AddressState ?? ''),
              postcode: String(payload.AddressPostcode ?? ''),
              country: 'Australia',
              acn,
              source: 'ABR_JSON',
            };
          }
        }
      } catch (e) {
        this.logger.warn(
          `ABR JSON lookup failed for ${cleanAbn}: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }

    return {
      abn: cleanAbn,
      entityName: '',
      entityType: 'Company' as const,
      status: 'Valid ABN',
      gstRegistered: false,
      state: '',
      postcode: '',
      country: 'Australia',
      source: 'local-validation',
      message:
        'ABN is valid. Set ABR_AUTHENTICATION_GUID (or legacy ABR_GUID) in the backend environment to auto-fill from the Australian Business Register.',
    };
  }

  // ──────────────────────────────────────────────────────────────────────
  // CRM field history (audit who changed what) + client-portal self-edit
  // ──────────────────────────────────────────────────────────────────────

  private actorKindFor(actor: AuthenticatedUser): CrmEditActorKindV2 {
    if (actor.role === UserRole.USER) return CrmEditActorKindV2.USER;
    if (actor.role === UserRole.ADMIN) return CrmEditActorKindV2.SYSTEM;
    if (actor.memberKind === TenantMemberKind.CLIENT_PORTAL) {
      return CrmEditActorKindV2.CLIENT_PORTAL;
    }
    return CrmEditActorKindV2.STAFF;
  }

  /**
   * Writes one row per changed scalar field. Skips when before/after are
   * equal after normalisation. Safe to call in the same transaction (or
   * outside one) — failures are logged but never propagated, so an audit
   * problem cannot break a CRM update.
   */
  private async logFieldHistory(
    actor: AuthenticatedUser,
    clientId: string,
    resourceType: CrmCustomFieldAttachToV2,
    resourceId: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    trackedFields: string[],
  ): Promise<void> {
    const rows: Prisma.CrmFieldHistoryV2CreateManyInput[] = [];
    const kind = this.actorKindFor(actor);
    for (const field of trackedFields) {
      const oldRaw = before[field];
      const newRaw = after[field];
      if (oldRaw === undefined && newRaw === undefined) continue;
      const oldNorm =
        oldRaw === null || oldRaw === undefined ? null : String(oldRaw).trim();
      const newNorm =
        newRaw === null || newRaw === undefined ? null : String(newRaw).trim();
      if (oldNorm === newNorm) continue;
      rows.push({
        clientId,
        resourceType,
        resourceId,
        fieldKey: field,
        oldValue: oldNorm,
        newValue: newNorm,
        actorUserId: actor.userId,
        actorKind: kind,
      });
    }
    if (rows.length === 0) return;
    try {
      await this.prisma.crmFieldHistoryV2.createMany({ data: rows });
    } catch (err) {
      this.logger?.warn?.(
        `crm field history write failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private async resolvePortalContact(actor: AuthenticatedUser, clientId: string) {
    const email = actor.email.trim().toLowerCase();
    const contact = await this.prisma.crmContactV2.findFirst({
      where: {
        clientId,
        hasPortalAccess: true,
        email: { equals: email, mode: 'insensitive' },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        role: true,
        entityId: true,
        entity: {
          select: { id: true, entityName: true, entityType: true, status: true },
        },
      },
    });
    if (!contact) {
      throw new NotFoundException('Portal contact not found');
    }
    return contact;
  }

  /** CLIENT_PORTAL: read my contact record (the one tied to my login email). */
  async getMyPortalContact(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    if (
      actor.role !== UserRole.CLIENT ||
      actor.memberKind !== TenantMemberKind.CLIENT_PORTAL
    ) {
      throw new ForbiddenException('Only client portal users');
    }
    return this.resolvePortalContact(actor, clientId);
  }

  /**
   * CLIENT_PORTAL: update fields on my own contact record. The allow-list is
   * intentionally narrow — name + phone — to avoid letting a portal user
   * pivot into tenant data (entityId, hasPortalAccess, tfn, role, etc.).
   * Every change is logged in CrmFieldHistoryV2 with actorKind = CLIENT_PORTAL
   * so the tenant UI can show a "Last edited by client" badge.
   */
  async updateMyPortalContact(
    actor: AuthenticatedUser,
    dto: { firstName?: string; lastName?: string; phone?: string },
  ) {
    const clientId = this.requireClient(actor);
    if (
      actor.role !== UserRole.CLIENT ||
      actor.memberKind !== TenantMemberKind.CLIENT_PORTAL
    ) {
      throw new ForbiddenException('Only client portal users');
    }
    const contact = await this.resolvePortalContact(actor, clientId);
    const data: Prisma.CrmContactV2UpdateInput = {};
    if (dto.firstName !== undefined) data.firstName = dto.firstName.trim();
    if (dto.lastName !== undefined) data.lastName = dto.lastName.trim();
    if (dto.phone !== undefined) data.phone = dto.phone.trim();
    if (Object.keys(data).length === 0) return contact;

    const updated = await this.prisma.crmContactV2.update({
      where: { id: contact.id },
      data,
    });
    await this.logFieldHistory(
      actor,
      clientId,
      CrmCustomFieldAttachToV2.CONTACT,
      contact.id,
      contact,
      updated,
      ['firstName', 'lastName', 'phone'],
    );
    return updated;
  }

  async listEntityFieldHistory(actor: AuthenticatedUser, entityId: string) {
    const clientId = this.requireClient(actor);
    // CLIENT_PORTAL must be allow-listed for this entity to read its history.
    if (
      actor.role === UserRole.CLIENT &&
      actor.memberKind === TenantMemberKind.CLIENT_PORTAL
    ) {
      const allowed = await this.getAllowedEntityIdsForContact(
        clientId,
        actor.email,
      );
      if (!allowed.has(entityId)) {
        throw new ForbiddenException('Not allowed to access this entity');
      }
    } else if (actor.role !== UserRole.USER && actor.role !== UserRole.CLIENT) {
      throw new ForbiddenException('Not allowed');
    }
    return this.prisma.crmFieldHistoryV2.findMany({
      where: {
        clientId,
        resourceType: CrmCustomFieldAttachToV2.ENTITY,
        resourceId: entityId,
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        actor: {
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

  async listContactFieldHistory(actor: AuthenticatedUser, contactId: string) {
    const clientId = this.requireClient(actor);
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only tenant staff can read contact history');
    }
    return this.prisma.crmFieldHistoryV2.findMany({
      where: {
        clientId,
        resourceType: CrmCustomFieldAttachToV2.CONTACT,
        resourceId: contactId,
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        actor: {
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

  private async getAllowedEntityIdsForContact(clientId: string, email: string): Promise<Set<string>> {
    const contact = await this.prisma.crmContactV2.findFirst({
      where: {
        clientId,
        hasPortalAccess: true,
        email: { equals: email, mode: 'insensitive' },
      },
      select: {
        id: true,
        entityId: true,
        clientRecordLinks: {
          select: { allowedEntityIds: true },
        },
      },
    });

    if (!contact) return new Set();

    const ids = new Set<string>();
    if (contact.entityId) ids.add(contact.entityId);
    for (const link of contact.clientRecordLinks) {
      if (link.allowedEntityIds) {
        for (const id of link.allowedEntityIds) {
          ids.add(id);
        }
      }
    }
    return ids;
  }
}
