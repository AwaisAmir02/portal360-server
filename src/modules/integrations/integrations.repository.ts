import { Injectable } from '@nestjs/common';
import { IntegrationProvider, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/** Avoid wrapping hundreds of upserts in one `$transaction` (default 5s interactive timeout on Neon). */
const SYNCED_UPSERT_CONCURRENCY = 25;

/** Hard cap when UI needs in-memory filter/sort (prevents OOM on huge Xero datasets). */
const SYNCED_RECORDS_LIST_MAX = 10_000;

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

  updateConnectionExternalOrg(
    clientId: string,
    provider: IntegrationProvider,
    data: Pick<
      Prisma.IntegrationConnectionUpdateInput,
      'externalOrgId' | 'externalOrgName'
    >,
  ) {
    return this.prisma.integrationConnection.updateMany({
      where: { clientId, provider },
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

  updateConnectionMetadata(
    clientId: string,
    provider: IntegrationProvider,
    metadata: Prisma.InputJsonValue,
  ) {
    return this.prisma.integrationConnection.updateMany({
      where: { clientId, provider },
      data: { metadata },
    });
  }

  /** Shallow merge into existing JSON metadata (preserves `connectedAt`, etc.). */
  async patchConnectionMetadata(
    clientId: string,
    provider: IntegrationProvider,
    patch: Record<string, unknown>,
  ) {
    const conn = await this.findConnectionByClientProvider(clientId, provider);
    const base =
      conn?.metadata && typeof conn.metadata === 'object'
        ? ({ ...(conn.metadata as Record<string, unknown>) } as Record<
            string,
            unknown
          >)
        : {};
    const next: Record<string, unknown> = { ...base, ...patch };
    if (patch.pmSync !== undefined && typeof patch.pmSync === 'object') {
      const prevPm = base.pmSync;
      next.pmSync =
        prevPm && typeof prevPm === 'object'
          ? {
              ...(prevPm as Record<string, unknown>),
              ...(patch.pmSync as Record<string, unknown>),
            }
          : patch.pmSync;
    }
    if (patch.syncPolicy !== undefined && typeof patch.syncPolicy === 'object') {
      const prevSp = base.syncPolicy;
      next.syncPolicy =
        prevSp && typeof prevSp === 'object'
          ? {
              ...(prevSp as Record<string, unknown>),
              ...(patch.syncPolicy as Record<string, unknown>),
            }
          : patch.syncPolicy;
    }
    if (patch.checkpoints !== undefined && typeof patch.checkpoints === 'object') {
      const prevCp = base.checkpoints;
      next.checkpoints =
        prevCp && typeof prevCp === 'object'
          ? {
              ...(prevCp as Record<string, unknown>),
              ...(patch.checkpoints as Record<string, unknown>),
            }
          : patch.checkpoints;
    }
    return this.prisma.integrationConnection.updateMany({
      where: { clientId, provider },
      data: { metadata: next as Prisma.InputJsonValue },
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

  findSyncedRecordsAll(
    clientId: string,
    provider: IntegrationProvider,
    resourceType: string,
  ) {
    return this.prisma.syncedExternalRecord.findMany({
      where: { clientId, provider, resourceType },
      orderBy: { updatedAt: 'desc' },
      take: SYNCED_RECORDS_LIST_MAX,
      select: {
        id: true,
        externalId: true,
        payload: true,
        syncedAt: true,
        updatedAt: true,
      },
    });
  }

  /**
   * Idempotent upserts for integration sync workers (batched per page).
   * Each upsert runs in its own DB statement (no single long interactive transaction),
   * so Prisma’s default 5s batch-tx timeout cannot expire on large contact/invoice pages.
   */
  async upsertSyncedRows(
    clientId: string,
    provider: IntegrationProvider,
    resourceType: string,
    rows: Array<{ externalId: string; payload: Prisma.InputJsonValue }>,
  ): Promise<number> {
    if (!rows.length) return 0;
    const upsertOne = (row: (typeof rows)[0]) =>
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
      });

    for (let i = 0; i < rows.length; i += SYNCED_UPSERT_CONCURRENCY) {
      const slice = rows.slice(i, i + SYNCED_UPSERT_CONCURRENCY);
      await Promise.all(slice.map((row) => upsertOne(row)));
    }
    return rows.length;
  }

  updateConnectionStatus(id: string, status: string) {
    return this.prisma.integrationConnection.update({
      where: { id },
      data: { status },
    });
  }

  /** Connections that should be refreshed before `horizon` (typically now + 24h). */
  findManyConnectionsForProactiveTokenRefresh(horizon: Date) {
    return this.prisma.integrationConnection.findMany({
      where: {
        refreshTokenEnc: { not: null },
        status: { notIn: ['disconnected', 'needs_reauth'] },
        OR: [{ tokenExpiresAt: null }, { tokenExpiresAt: { lte: horizon } }],
      },
    });
  }
}
