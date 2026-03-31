import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ExternalMappingStatus,
  IntegrationProvider,
} from '@prisma/client';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CrmService } from '../crm/crm.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { mapSyncedPayloadToListSummary } from '../integrations/mapping/synced-record-list.mapper';
import { mapJsonToXeroContactMapped } from '../integrations/mapping/xero/xero-contact.mapper';
import { PiIntelligenceRepository } from './pi-intelligence.repository';

function parseProvider(raw: string): IntegrationProvider {
  const p = raw.toUpperCase();
  if (p === 'XERO' || p === 'MYOB' || p === 'QUICKBOOKS')
    return p as IntegrationProvider;
  throw new BadRequestException('Invalid provider');
}

@Injectable()
export class PiIntelligenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: PiIntelligenceRepository,
    private readonly crm: CrmService,
    private readonly integrations: IntegrationsService,
  ) {}

  private async requireTenant(actor: AuthenticatedUser): Promise<string> {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'PI Intelligence is not available for client portal accounts',
    );
    if (!actor.clientId) {
      throw new ForbiddenException('Client scope required');
    }
    return actor.clientId;
  }

  async status(actor: AuthenticatedUser) {
    const clientId = await this.requireTenant(actor);
    const providers: IntegrationProvider[] = ['XERO', 'MYOB', 'QUICKBOOKS'];
    const out = await Promise.all(
      providers.map(async (provider) => {
        const conn = await this.repo.findConnection(clientId, provider);
        const synced = await this.prisma.syncedExternalRecord.count({
          where: {
            clientId,
            provider,
            resourceType: { in: this.repo.resourceTypesFor(provider) },
          },
        });
        return {
          provider,
          connected: Boolean(conn),
          externalOrgName: conn?.externalOrgName ?? null,
          lastSyncAt: conn?.lastSyncAt ?? null,
          lastSyncError: conn?.lastSyncError ?? null,
          syncedContactCount: synced,
        };
      }),
    );
    return { providers: out };
  }

  async listContacts(
    actor: AuthenticatedUser,
    providerRaw: string,
    query: {
      filter: 'all' | 'unmapped' | 'mapped' | 'ignored';
      page: number;
      pageSize: number;
    },
  ) {
    const clientId = await this.requireTenant(actor);
    const provider = parseProvider(providerRaw);
    const page = Math.max(1, query.page);
    const pageSize = Math.min(100, Math.max(1, query.pageSize));
    const skip = (page - 1) * pageSize;

    if (query.filter === 'unmapped') {
      const { rows, total } = await this.repo.listUnmappedPage(
        clientId,
        provider,
        skip,
        pageSize,
      );
      return {
        filter: query.filter,
        page,
        pageSize,
        total,
        items: rows.map((r) =>
          this.serializeRecord(r, provider, null),
        ),
      };
    }

    if (query.filter === 'mapped') {
      const { rows, total } = await this.repo.listMappingsWithLeads(
        clientId,
        provider,
        ExternalMappingStatus.MAPPED,
        skip,
        pageSize,
      );
      const items = await Promise.all(
        rows.map(async (m) => {
          const rec = await this.repo.getSyncedRecord(
            clientId,
            provider,
            m.resourceType,
            m.externalId,
          );
          return this.serializeRecord(rec, provider, m);
        }),
      );
      return {
        filter: query.filter,
        page,
        pageSize,
        total,
        items: items.filter(Boolean),
      };
    }

    if (query.filter === 'ignored') {
      const { rows, total } = await this.repo.listMappingsWithLeads(
        clientId,
        provider,
        ExternalMappingStatus.IGNORED,
        skip,
        pageSize,
      );
      const items = await Promise.all(
        rows.map(async (m) => {
          const rec = await this.repo.getSyncedRecord(
            clientId,
            provider,
            m.resourceType,
            m.externalId,
          );
          return this.serializeRecord(rec, provider, m);
        }),
      );
      return {
        filter: query.filter,
        page,
        pageSize,
        total,
        items: items.filter(Boolean),
      };
    }

    const { rows, total } = await this.repo.listAllPage(
      clientId,
      provider,
      skip,
      pageSize,
    );
    return {
      filter: 'all' as const,
      page,
      pageSize,
      total,
      items: rows.map(({ record, mapping }) =>
        this.serializeRecord(record, provider, mapping),
      ),
    };
  }

  private serializeRecord(
    record: {
      id: string;
      resourceType: string;
      externalId: string;
      payload: unknown;
      syncedAt: Date;
      updatedAt: Date;
    } | null,
    provider: IntegrationProvider,
    mapping: {
      id: string;
      status: ExternalMappingStatus;
      resourceType: string;
      externalId: string;
      crmLeadId: string | null;
      crmLead: {
        id: string;
        title: string;
        companyName: string | null;
        email: string | null;
        status: string;
      } | null;
    } | null,
  ) {
    if (!record) {
      return {
        syncedRecordId: null,
        resourceType: mapping?.resourceType ?? null,
        externalId: mapping?.externalId ?? null,
        summary: null,
        mapping: mapping
          ? {
              id: mapping.id,
              status: mapping.status,
              crmLead: mapping.crmLead,
            }
          : null,
      };
    }
    const summary = mapSyncedPayloadToListSummary(
      provider,
      record.resourceType,
      record.externalId,
      record.payload,
    );
    return {
      syncedRecordId: record.id,
      resourceType: record.resourceType,
      externalId: record.externalId,
      summary,
      syncedAt: record.syncedAt,
      updatedAt: record.updatedAt,
      mapping: mapping
        ? {
            id: mapping.id,
            status: mapping.status,
            crmLead: mapping.crmLead,
          }
        : null,
    };
  }

  async listCrmTargets(actor: AuthenticatedUser, q?: string) {
    const clientId = await this.requireTenant(actor);
    return this.repo.listCrmLeadsLite(clientId, q);
  }

  async ignoreContact(
    actor: AuthenticatedUser,
    providerRaw: string,
    resourceType: string,
    externalId: string,
  ) {
    const clientId = await this.requireTenant(actor);
    const provider = parseProvider(providerRaw);
    const rec = await this.repo.getSyncedRecord(
      clientId,
      provider,
      resourceType,
      externalId,
    );
    if (!rec) throw new NotFoundException('Synced contact not found');
    await this.repo.upsertMapping({
      clientId,
      provider,
      resourceType,
      externalId,
      status: ExternalMappingStatus.IGNORED,
      crmLeadId: null,
      createdByUserId: actor.userId,
    });
    return { ok: true };
  }

  async linkToLead(
    actor: AuthenticatedUser,
    providerRaw: string,
    resourceType: string,
    externalId: string,
    crmLeadId: string,
  ) {
    const clientId = await this.requireTenant(actor);
    const provider = parseProvider(providerRaw);
    const rec = await this.repo.getSyncedRecord(
      clientId,
      provider,
      resourceType,
      externalId,
    );
    if (!rec) throw new NotFoundException('Synced contact not found');
    await this.crm.getLead(actor, crmLeadId);
    await this.repo.upsertMapping({
      clientId,
      provider,
      resourceType,
      externalId,
      status: ExternalMappingStatus.MAPPED,
      crmLeadId,
      createdByUserId: actor.userId,
    });
    return { ok: true };
  }

  async createLeadFromExternal(
    actor: AuthenticatedUser,
    providerRaw: string,
    resourceType: string,
    externalId: string,
    body: { title?: string; notes?: string },
  ) {
    const clientId = await this.requireTenant(actor);
    const provider = parseProvider(providerRaw);
    const rec = await this.repo.getSyncedRecord(
      clientId,
      provider,
      resourceType,
      externalId,
    );
    if (!rec) throw new NotFoundException('Synced contact not found');

    let title = body.title?.trim();
    let notes = body.notes?.trim();
    let email: string | undefined;
    let phone: string | undefined;
    let companyName: string | undefined;
    let firstName: string | undefined;
    let lastName: string | undefined;

    if (provider === 'XERO' && resourceType === 'Contacts') {
      const m = mapJsonToXeroContactMapped(rec.payload, externalId);
      if (m) {
        title ??= m.name;
        email = m.email;
        phone = m.phone;
        companyName = m.name;
        firstName = m.firstName;
        lastName = m.lastName;
        notes ??= `Imported from Xero contact ${externalId}`;
      }
    }
    title ??= `Imported contact ${externalId}`;
    notes ??= `Imported from ${provider} (${resourceType})`;

    const lead = await this.crm.createLead(actor, {
      title,
      email,
      phone,
      companyName,
      firstName,
      lastName,
      notes,
      source: `${provider.toLowerCase()}_pi_import`,
    });

    await this.repo.upsertMapping({
      clientId,
      provider,
      resourceType,
      externalId,
      status: ExternalMappingStatus.MAPPED,
      crmLeadId: lead.id,
      createdByUserId: actor.userId,
    });

    return { lead, mapping: { status: 'MAPPED', crmLeadId: lead.id } };
  }

  async resync(actor: AuthenticatedUser, providerRaw: string) {
    await this.requireTenant(actor);
    const provider = parseProvider(providerRaw);
    return this.integrations.enqueueSync(actor, provider, 'full');
  }
}
