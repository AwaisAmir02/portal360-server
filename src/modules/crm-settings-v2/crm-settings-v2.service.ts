import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { compare } from 'bcrypt';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCustomFieldV2Dto } from './dto/create-custom-field.dto';
import { CreateSavedFilterV2Dto } from './dto/create-saved-filter.dto';
import { RevealProtectedFieldDto } from './dto/reveal-protected-field.dto';
import { UpsertFieldProtectionPolicyDto } from './dto/upsert-field-protection-policy.dto';

@Injectable()
export class CrmSettingsV2Service {
  constructor(private readonly prisma: PrismaService) {}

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
    if (!policy?.isProtected) return { allowed: true };
    if (!policy.requirePassword) return { allowed: true };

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
    return { allowed: true };
  }
}
