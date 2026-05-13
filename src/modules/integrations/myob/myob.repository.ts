import { Injectable } from '@nestjs/common';
import { ExternalMappingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntegrationsRepository } from '../integrations.repository';

@Injectable()
export class MyobRepository {
  constructor(
    private readonly integrations: IntegrationsRepository,
    private readonly prisma: PrismaService,
  ) {}

  // ─── Connection ───────────────────────────────────────────────────────────

  findConnection(clientId: string) {
    return this.integrations.findConnectionByClientProvider(clientId, 'MYOB');
  }

  // ─── Synced records ───────────────────────────────────────────────────────

  /**
   * Legacy helper: extracts UID/Id from raw items (preserved for backward compat).
   * New sync path uses {@link upsertSyncedResourceRows} directly with pre-computed IDs.
   */
  upsertSyncedResourcePage(
    clientId: string,
    resourceType: string,
    items: Record<string, unknown>[],
  ): Promise<number> {
    const rows: Array<{ externalId: string; payload: Prisma.InputJsonValue }> = [];
    for (const row of items) {
      const externalId =
        (typeof row['UID'] === 'string' && row['UID']) ||
        (typeof row['Id'] === 'string' && row['Id']) ||
        null;
      if (externalId) rows.push({ externalId, payload: row as Prisma.InputJsonValue });
    }
    return this.integrations.upsertSyncedRows(clientId, 'MYOB', resourceType, rows);
  }

  /** New path: caller supplies the stable externalId (used by expanded sync service). */
  upsertSyncedResourceRows(
    clientId: string,
    resourceType: string,
    rows: Array<{ externalId: string; payload: Record<string, unknown> }>,
  ): Promise<number> {
    return this.integrations.upsertSyncedRows(
      clientId,
      'MYOB',
      resourceType,
      rows.map((r) => ({ externalId: r.externalId, payload: r.payload as Prisma.InputJsonValue })),
    );
  }

  findSyncedContactsPage(clientId: string, skip: number, take: number) {
    return this.integrations.findSyncedRecordsPage(clientId, 'MYOB', 'Customers', skip, take);
  }

  findSyncedContactsAll(clientId: string) {
    return this.integrations.findSyncedRecordsAll(clientId, 'MYOB', 'Customers');
  }

  findSyncedReportData(
    clientId: string,
    resourceType: 'ProfitAndLossSummary' | 'BalanceSheetSummary',
  ) {
    return this.integrations.findSyncedRecordsAll(clientId, 'MYOB', resourceType);
  }

  findSyncedResourceAll(clientId: string, resourceType: string) {
    return this.integrations.findSyncedRecordsAll(clientId, 'MYOB', resourceType);
  }

  async findSyncedPage(clientId: string, resourceType: string, skip: number, take: number) {
    const [rows] = await this.integrations.findSyncedRecordsPage(clientId, 'MYOB', resourceType, skip, take);
    return rows;
  }

  // ─── ExternalContactMapping ───────────────────────────────────────────────

  findContactMappings(
    clientId: string,
    options?: { status?: ExternalMappingStatus; resourceType?: string },
  ) {
    return this.prisma.externalContactMapping.findMany({
      where: {
        clientId,
        provider: 'MYOB',
        ...(options?.status !== undefined && { status: options.status }),
        ...(options?.resourceType !== undefined && { resourceType: options.resourceType }),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  findContactMapping(clientId: string, externalId: string, resourceType = 'Customers') {
    return this.prisma.externalContactMapping.findUnique({
      where: {
        clientId_provider_resourceType_externalId: {
          clientId,
          provider: 'MYOB',
          resourceType,
          externalId,
        },
      },
    });
  }

  upsertContactMapping(data: {
    clientId: string;
    externalId: string;
    resourceType: string;
    status: ExternalMappingStatus;
    crmLeadId?: string | null;
    notes?: string | null;
    createdByUserId?: string | null;
  }) {
    const key = {
      clientId: data.clientId,
      provider: 'MYOB' as const,
      resourceType: data.resourceType,
      externalId: data.externalId,
    };
    return this.prisma.externalContactMapping.upsert({
      where: { clientId_provider_resourceType_externalId: key },
      create: {
        ...key,
        status: data.status,
        crmLeadId: data.crmLeadId ?? null,
        notes: data.notes ?? null,
        createdByUserId: data.createdByUserId ?? null,
      },
      update: {
        status: data.status,
        ...(data.crmLeadId !== undefined && { crmLeadId: data.crmLeadId }),
        ...(data.notes !== undefined && { notes: data.notes }),
      },
    });
  }

  updateContactMappingStatus(
    clientId: string,
    externalId: string,
    resourceType: string,
    status: ExternalMappingStatus,
    crmLeadId?: string | null,
  ) {
    return this.prisma.externalContactMapping.updateMany({
      where: { clientId, provider: 'MYOB', resourceType, externalId },
      data: {
        status,
        ...(crmLeadId !== undefined && { crmLeadId }),
      },
    });
  }

  /**
   * Returns the set of externalIds that already have a MAPPED or IGNORED mapping.
   * Used to compute the "unmapped" list without a database JOIN.
   */
  async findMappedOrIgnoredExternalIds(
    clientId: string,
    resourceType: string,
  ): Promise<Set<string>> {
    const rows = await this.prisma.externalContactMapping.findMany({
      where: {
        clientId,
        provider: 'MYOB',
        resourceType,
        status: { in: ['MAPPED', 'IGNORED'] },
      },
      select: { externalId: true },
    });
    return new Set(rows.map((r) => r.externalId));
  }
}
