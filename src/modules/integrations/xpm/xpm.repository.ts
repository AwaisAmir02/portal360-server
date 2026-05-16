import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { IntegrationConnection } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntegrationsRepository } from '../integrations.repository';

const PROVIDER = 'XPM' as const;

@Injectable()
export class XpmRepository {
  constructor(
    private readonly integrations: IntegrationsRepository,
    private readonly prisma: PrismaService,
  ) {}

  findConnection(clientId: string): Promise<IntegrationConnection | null> {
    return this.integrations.findConnectionByClientProvider(clientId, PROVIDER);
  }

  upsertConnection(data: {
    clientId: string;
    connectedByUserId?: string | null;
    externalOrgId: string;
    externalOrgName?: string | null;
    accessTokenEnc: string;
    refreshTokenEnc?: string | null;
    tokenExpiresAt?: Date | null;
    metadata?: Record<string, unknown>;
  }): Promise<IntegrationConnection> {
    const meta = (data.metadata ?? {}) as Prisma.InputJsonValue;
    return this.integrations.upsertConnection({
      where: { clientId_provider: { clientId: data.clientId, provider: PROVIDER } },
      create: {
        clientId: data.clientId,
        provider: PROVIDER,
        connectedByUserId: data.connectedByUserId ?? null,
        externalOrgId: data.externalOrgId,
        externalOrgName: data.externalOrgName ?? null,
        accessTokenEnc: data.accessTokenEnc,
        refreshTokenEnc: data.refreshTokenEnc ?? null,
        tokenExpiresAt: data.tokenExpiresAt ?? null,
        metadata: meta,
        status: 'connected',
      },
      update: {
        connectedByUserId: data.connectedByUserId ?? null,
        externalOrgId: data.externalOrgId,
        externalOrgName: data.externalOrgName ?? null,
        accessTokenEnc: data.accessTokenEnc,
        refreshTokenEnc: data.refreshTokenEnc ?? null,
        tokenExpiresAt: data.tokenExpiresAt ?? null,
        metadata: meta,
        status: 'connected',
      },
    });
  }

  deleteConnection(clientId: string) {
    return this.integrations.deleteConnections(clientId, PROVIDER);
  }

  upsertSyncedRows(
    clientId: string,
    resourceType: string,
    rows: Array<{ externalId: string; payload: Prisma.InputJsonValue }>,
  ) {
    return this.integrations.upsertSyncedRows(clientId, PROVIDER, resourceType, rows);
  }

  async findSyncedPage(
    clientId: string,
    resourceType: string,
    page = 1,
    pageSize = 50,
  ) {
    const take = Math.min(200, Math.max(1, pageSize));
    const skip = Math.max(0, (page - 1) * take);
    const [records, total] = await this.integrations.findSyncedRecordsPage(
      clientId,
      PROVIDER,
      resourceType,
      skip,
      take,
    );
    return {
      data: records,
      total,
      page,
      pageSize: take,
      totalPages: Math.ceil(total / take),
    };
  }

  patchMetadata(clientId: string, patch: Record<string, unknown>) {
    return this.integrations.patchConnectionMetadata(clientId, PROVIDER, patch);
  }

  setLastSync(clientId: string, error?: string | null) {
    return this.integrations.updateManyLastSync(clientId, PROVIDER, {
      lastSyncAt: new Date(),
      lastSyncError: error ?? null,
    });
  }

  async findAllExternalIds(clientId: string, resourceType: string): Promise<string[]> {
    const rows = await this.prisma.syncedExternalRecord.findMany({
      where: { clientId, provider: PROVIDER, resourceType },
      select: { externalId: true },
    });
    return rows.map((r) => r.externalId);
  }

  /** Soft-deletes records by injecting `_archivedAt` into their JSON payload. */
  async markAsArchived(clientId: string, resourceType: string, externalIds: string[]): Promise<void> {
    const archivedAt = new Date().toISOString();
    for (const externalId of externalIds) {
      const row = await this.prisma.syncedExternalRecord.findUnique({
        where: {
          clientId_provider_resourceType_externalId: {
            clientId, provider: PROVIDER, resourceType, externalId,
          },
        },
        select: { payload: true },
      });
      if (!row) continue;
      const patched: Prisma.InputJsonValue = {
        ...(row.payload as Record<string, unknown>),
        _archivedAt: archivedAt,
      };
      await this.prisma.syncedExternalRecord.update({
        where: {
          clientId_provider_resourceType_externalId: {
            clientId, provider: PROVIDER, resourceType, externalId,
          },
        },
        data: { payload: patched },
      });
    }
  }
}
