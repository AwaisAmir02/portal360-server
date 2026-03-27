import { Injectable } from '@nestjs/common';
import { IntegrationProvider, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const CONNECTION_LIST_SELECT = {
  id: true,
  provider: true,
  status: true,
  externalOrgId: true,
  externalOrgName: true,
  tokenExpiresAt: true,
  lastSyncAt: true,
  lastSyncError: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class IntegrationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findManyConnectionsForClient(clientId: string) {
    return this.prisma.integrationConnection.findMany({
      where: { clientId },
      select: CONNECTION_LIST_SELECT,
      orderBy: { provider: 'asc' },
    });
  }

  deleteConnections(clientId: string, provider: IntegrationProvider) {
    return this.prisma.integrationConnection.deleteMany({
      where: { clientId, provider },
    });
  }

  upsertConnection(args: Prisma.IntegrationConnectionUpsertArgs) {
    return this.prisma.integrationConnection.upsert(args);
  }

  findConnectionByClientProvider(
    clientId: string,
    provider: IntegrationProvider,
  ) {
    return this.prisma.integrationConnection.findUnique({
      where: { clientId_provider: { clientId, provider } },
    });
  }

  findConnectionById(id: string) {
    return this.prisma.integrationConnection.findUnique({ where: { id } });
  }

  updateConnectionTokens(
    connectionId: string,
    data: Pick<
      Prisma.IntegrationConnectionUpdateInput,
      'accessTokenEnc' | 'refreshTokenEnc' | 'tokenExpiresAt'
    >,
  ) {
    return this.prisma.integrationConnection.update({
      where: { id: connectionId },
      data,
    });
  }

  updateManyLastSync(
    clientId: string,
    provider: IntegrationProvider,
    data: { lastSyncAt?: Date; lastSyncError?: string | null },
  ) {
    return this.prisma.integrationConnection.updateMany({
      where: { clientId, provider },
      data,
    });
  }

  findSyncedRecordsPage(
    clientId: string,
    provider: IntegrationProvider,
    resourceType: string,
    skip: number,
    take: number,
  ) {
    return Promise.all([
      this.prisma.syncedExternalRecord.findMany({
        where: { clientId, provider, resourceType },
        orderBy: { updatedAt: 'desc' },
        take,
        skip,
        select: {
          id: true,
          externalId: true,
          payload: true,
          syncedAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.syncedExternalRecord.count({
        where: { clientId, provider, resourceType },
      }),
    ]);
  }

  /**
   * Idempotent upserts for integration sync workers (batched per page).
   */
  async upsertSyncedRows(
    clientId: string,
    provider: IntegrationProvider,
    resourceType: string,
    rows: Array<{ externalId: string; payload: Prisma.InputJsonValue }>,
  ): Promise<number> {
    if (!rows.length) return 0;
    const ops = rows.map((row) =>
      this.prisma.syncedExternalRecord.upsert({
        where: {
          clientId_provider_resourceType_externalId: {
            clientId,
            provider,
            resourceType,
            externalId: row.externalId,
          },
        },
        create: {
          clientId,
          provider,
          resourceType,
          externalId: row.externalId,
          payload: row.payload,
        },
        update: {
          payload: row.payload,
          syncedAt: new Date(),
        },
      }),
    );
    await this.prisma.$transaction(ops);
    return ops.length;
  }

  /** Connections that should be refreshed before `horizon` (typically now + 24h). */
  findManyConnectionsForProactiveTokenRefresh(horizon: Date) {
    return this.prisma.integrationConnection.findMany({
      where: {
        refreshTokenEnc: { not: null },
        OR: [{ tokenExpiresAt: null }, { tokenExpiresAt: { lte: horizon } }],
      },
    });
  }
}
