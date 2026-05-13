import { Injectable } from '@nestjs/common';
import {
  ExternalMappingStatus,
  IntegrationProvider,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export const PI_CONTACT_RESOURCE_TYPES: Record<IntegrationProvider, string[]> =
  {
    XERO: ['Contacts'],
    MYOB: ['Contact_Customer', 'Contact_Supplier'],
    QUICKBOOKS: ['Customer'],
    GMAIL: [],
    OUTLOOK: [],
    XPM: ['Clients'],
  };

@Injectable()
export class PiIntelligenceRepository {
  constructor(private readonly prisma: PrismaService) {}

  resourceTypesFor(provider: IntegrationProvider): string[] {
    return PI_CONTACT_RESOURCE_TYPES[provider];
  }

  findConnection(clientId: string, provider: IntegrationProvider) {
    return this.prisma.integrationConnection.findUnique({
      where: { clientId_provider: { clientId, provider } },
      select: {
        id: true,
        status: true,
        externalOrgName: true,
        lastSyncAt: true,
        lastSyncError: true,
      },
    });
  }

  getSyncedRecord(
    clientId: string,
    provider: IntegrationProvider,
    resourceType: string,
    externalId: string,
  ) {
    return this.prisma.syncedExternalRecord.findUnique({
      where: {
        clientId_provider_resourceType_externalId: {
          clientId,
          provider,
          resourceType,
          externalId,
        },
      },
    });
  }

  async listMappingsWithLeads(
    clientId: string,
    provider: IntegrationProvider,
    status: ExternalMappingStatus,
    skip: number,
    take: number,
  ) {
    const types = this.resourceTypesFor(provider);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.externalContactMapping.findMany({
        where: {
          clientId,
          provider,
          resourceType: { in: types },
          status,
        },
        include: {
          crmLead: {
            select: {
              id: true,
              title: true,
              companyName: true,
              email: true,
              status: true,
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.externalContactMapping.count({
        where: {
          clientId,
          provider,
          resourceType: { in: types },
          status,
        },
      }),
    ]);
    return { rows, total };
  }

  /**
   * Contacts with no mapping row, or mapping still PENDING (needs action).
   * Excludes rows that already have MAPPED or IGNORED mapping (same as NOT EXISTS in raw SQL).
   * Implemented with Prisma (not raw SQL) to avoid driver/enum/cast issues on some Postgres setups.
   */
  async listUnmappedPage(
    clientId: string,
    provider: IntegrationProvider,
    skip: number,
    take: number,
  ) {
    const types = this.resourceTypesFor(provider);

    const excludedPairs = await this.prisma.externalContactMapping.findMany({
      where: {
        clientId,
        provider,
        resourceType: { in: types },
        status: {
          in: [ExternalMappingStatus.MAPPED, ExternalMappingStatus.IGNORED],
        },
      },
      select: { resourceType: true, externalId: true },
    });

    const where: Prisma.SyncedExternalRecordWhereInput = {
      clientId,
      provider,
      resourceType: { in: types },
      ...(excludedPairs.length
        ? {
            NOT: {
              OR: excludedPairs.map((p) => ({
                resourceType: p.resourceType,
                externalId: p.externalId,
              })),
            },
          }
        : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.syncedExternalRecord.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.syncedExternalRecord.count({ where }),
    ]);

    return { rows, total };
  }

  async listAllPage(
    clientId: string,
    provider: IntegrationProvider,
    skip: number,
    take: number,
  ) {
    const types = this.resourceTypesFor(provider);
    const where: Prisma.SyncedExternalRecordWhereInput = {
      clientId,
      provider,
      resourceType: { in: types },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.syncedExternalRecord.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.syncedExternalRecord.count({ where }),
    ]);
    if (!rows.length) {
      return { rows: [], total };
    }
    const mappings = await this.prisma.externalContactMapping.findMany({
      where: {
        clientId,
        provider,
        OR: rows.map((r) => ({
          resourceType: r.resourceType,
          externalId: r.externalId,
        })),
      },
      include: {
        crmLead: {
          select: {
            id: true,
            title: true,
            companyName: true,
            email: true,
            status: true,
          },
        },
      },
    });
    const mapByKey = new Map(
      mappings.map((m) => [`${m.resourceType}:${m.externalId}`, m]),
    );
    return {
      rows: rows.map((r) => ({
        record: r,
        mapping: mapByKey.get(`${r.resourceType}:${r.externalId}`) ?? null,
      })),
      total,
    };
  }

  upsertMapping(args: {
    clientId: string;
    provider: IntegrationProvider;
    resourceType: string;
    externalId: string;
    status: ExternalMappingStatus;
    crmLeadId?: string | null;
    notes?: string | null;
    createdByUserId?: string | null;
  }) {
    return this.prisma.externalContactMapping.upsert({
      where: {
        clientId_provider_resourceType_externalId: {
          clientId: args.clientId,
          provider: args.provider,
          resourceType: args.resourceType,
          externalId: args.externalId,
        },
      },
      create: {
        clientId: args.clientId,
        provider: args.provider,
        resourceType: args.resourceType,
        externalId: args.externalId,
        status: args.status,
        crmLeadId: args.crmLeadId ?? null,
        notes: args.notes ?? null,
        createdByUserId: args.createdByUserId ?? null,
      },
      update: {
        status: args.status,
        crmLeadId: args.crmLeadId,
        notes: args.notes ?? undefined,
        updatedAt: new Date(),
      },
    });
  }

  listCrmLeadsLite(clientId: string, q?: string) {
    const qq = q?.trim();
    return this.prisma.crmLead.findMany({
      where: {
        clientId,
        ...(qq
          ? {
              OR: [
                { title: { contains: qq, mode: 'insensitive' } },
                { companyName: { contains: qq, mode: 'insensitive' } },
                { email: { contains: qq, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        title: true,
        companyName: true,
        email: true,
        status: true,
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
  }
}
