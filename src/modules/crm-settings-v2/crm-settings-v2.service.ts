import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { CrmCustomFieldAttachToV2, Prisma, UserRole } from '@prisma/client';
import { compare } from 'bcrypt';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCustomFieldV2Dto } from './dto/create-custom-field.dto';
import { CreateSavedFilterV2Dto } from './dto/create-saved-filter.dto';
import { RevealProtectedFieldDto } from './dto/reveal-protected-field.dto';
import { UpsertFieldProtectionPolicyDto } from './dto/upsert-field-protection-policy.dto';

const ENTITY_REVEAL_KEYS = new Set(['tfn', 'accountNumber', 'ausKey']);
const CONTACT_REVEAL_KEYS = new Set(['tfn', 'din', 'phone', 'email']);

@Injectable()
export class CrmSettingsV2Service {
  constructor(private readonly prisma: PrismaService) {}

  private async fetchProtectedFieldValue(
    clientId: string,
    attachTo: CrmCustomFieldAttachToV2,
    fieldKey: string,
    entityId?: string,
    contactId?: string,
  ): Promise<string | null> {
    if (attachTo === CrmCustomFieldAttachToV2.ENTITY) {
      if (!entityId || !ENTITY_REVEAL_KEYS.has(fieldKey)) {
        throw new BadRequestException('Invalid entity field reveal');
      }
      const row = await this.prisma.crmEntityV2.findFirst({
        where: { id: entityId, clientId },
        select: { tfn: true, accountNumber: true, ausKey: true },
      });
      if (!row) throw new BadRequestException('Entity not found');
      const v = row[fieldKey as keyof typeof row];
      return v != null && v !== '' ? String(v) : null;
    }
    if (attachTo === CrmCustomFieldAttachToV2.CONTACT) {
      if (!contactId || !CONTACT_REVEAL_KEYS.has(fieldKey)) {
        throw new BadRequestException('Invalid contact field reveal');
      }
      const row = await this.prisma.crmContactV2.findFirst({
        where: { id: contactId, clientId },
        select: { tfn: true, din: true, phone: true, email: true },
      });
      if (!row) throw new BadRequestException('Contact not found');
      const v = row[fieldKey as keyof typeof row];
      return v != null && String(v).trim() !== '' ? String(v) : null;
    }
    throw new BadRequestException('Unsupported attachTo');
  }

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client tenant required');
    return actor.clientId;
  }

  async createCustomField(actor: AuthenticatedUser, dto: CreateCustomFieldV2Dto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    return this.prisma.crmCustomFieldV2.create({
      data: {
        clientId,
        attachTo: dto.appliesTo ?? dto.attachTo,
        appliesTo: dto.appliesTo ?? dto.attachTo,
        name: dto.name.trim().toLowerCase(),
        label: dto.label.trim(),
        type: dto.type,
        options: dto.options ?? [],
        isMasked: dto.isMasked ?? false,
        isRequired: dto.isRequired ?? false,
      },
    });
  }

  async listCustomFields(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.crmCustomFieldV2.findMany({
      where: { clientId, isActive: true },
      orderBy: [{ attachTo: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async deleteCustomField(actor: AuthenticatedUser, id: string) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Only team members can delete custom fields',
      );
    }
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    
    // Verify field exists and belongs to this client
    const existing = await this.prisma.crmCustomFieldV2.findFirst({
      where: { id, clientId },
      select: { id: true },
    });
    if (!existing) {
      throw new ForbiddenException('Custom field not found or access denied');
    }
    
    // Soft delete by setting isActive to false
    return this.prisma.crmCustomFieldV2.update({
      where: { id },
      data: { isActive: false },
    });
  }

  async createSavedFilter(actor: AuthenticatedUser, dto: CreateSavedFilterV2Dto) {
    await assertNotClientPortal(actor, this.prisma);
    const clientId = this.requireClient(actor);
    return this.prisma.crmSavedFilterV2.create({
      data: {
        clientId,
        name: dto.name.trim(),
        attachTo: dto.attachTo,
        filterJson: dto.filterJson as Prisma.InputJsonValue,
        isDefault: dto.isDefault ?? false,
      },
    });
  }

  async listSavedFilters(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.crmSavedFilterV2.findMany({
      where: { clientId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async upsertPolicy(actor: AuthenticatedUser, dto: UpsertFieldProtectionPolicyDto) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only internal staff can manage protection policy');
    }
    const clientId = this.requireClient(actor);
    return this.prisma.crmFieldProtectionPolicyV2.upsert({
      where: {
        clientId_attachTo_fieldKey: {
          clientId,
          attachTo: dto.attachTo,
          fieldKey: dto.fieldKey,
        },
      },
      create: {
        clientId,
        attachTo: dto.attachTo,
        fieldKey: dto.fieldKey,
        isProtected: dto.isProtected,
        requirePassword: dto.requirePassword,
      },
      update: {
        isProtected: dto.isProtected,
        requirePassword: dto.requirePassword,
      },
    });
  }

  async revealProtectedField(actor: AuthenticatedUser, dto: RevealProtectedFieldDto) {
    const clientId = this.requireClient(actor);
    const policy = await this.prisma.crmFieldProtectionPolicyV2.findUnique({
      where: {
        clientId_attachTo_fieldKey: {
          clientId,
          attachTo: dto.attachTo,
          fieldKey: dto.fieldKey,
        },
      },
    });
    if (!policy?.isProtected) return { allowed: true as const };

    const value = await this.fetchProtectedFieldValue(
      clientId,
      dto.attachTo,
      dto.fieldKey,
      dto.entityId,
      dto.contactId,
    );

    if (!policy.requirePassword) {
      return { allowed: true as const, value };
    }

    const dbUser = await this.prisma.user.findFirst({
      where: { id: actor.userId, clientId },
      select: { passwordHash: true },
    });
    if (!dbUser?.passwordHash) {
      throw new ForbiddenException('Password verification unavailable');
    }
    const ok = await compare(dto.password, dbUser.passwordHash);
    if (!ok) throw new BadRequestException('Invalid password');

    await this.prisma.crmFieldRevealAuditV2.create({
      data: {
        clientId,
        userId: actor.userId,
        attachTo: dto.attachTo,
        fieldKey: dto.fieldKey,
        entityId: dto.entityId,
        contactId: dto.contactId,
      },
    });
    return { allowed: true as const, value };
  }

  async getHubPreferences(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    const row = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { crmHubPreferences: true },
    });
    const raw = row?.crmHubPreferences;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, unknown>;
    }
    return {};
  }

  async updateHubPreferences(actor: AuthenticatedUser, patch: Record<string, unknown>) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only staff can update CRM hub preferences');
    }
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { crmHubPreferences: true },
    });
    const base =
      existing?.crmHubPreferences &&
      typeof existing.crmHubPreferences === 'object' &&
      !Array.isArray(existing.crmHubPreferences)
        ? (existing.crmHubPreferences as Record<string, unknown>)
        : {};
    const merged = { ...base, ...patch };
    await this.prisma.client.update({
      where: { id: clientId },
      data: { crmHubPreferences: merged as Prisma.InputJsonValue },
    });
    return merged;
  }
}
