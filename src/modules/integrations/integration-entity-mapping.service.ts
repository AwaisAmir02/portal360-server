import { Injectable, Logger } from '@nestjs/common';
import { IntegrationProvider, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export type SyncStatus = 'synced' | 'pending' | 'error' | 'conflict';
export type SyncDirection = 'inbound' | 'outbound' | 'bidirectional';

export interface UpsertMappingArgs {
  clientId: string;
  provider: IntegrationProvider;
  portalEntityType: string;
  portalEntityId: string;
  externalEntityType: string;
  externalId: string;
  syncDirection?: SyncDirection;
  syncStatus?: SyncStatus;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class IntegrationEntityMappingService {
  private readonly logger = new Logger(IntegrationEntityMappingService.name);

  constructor(private readonly prisma: PrismaService) {}

  async upsertMapping(args: UpsertMappingArgs) {
    const {
      clientId,
      provider,
      portalEntityType,
      portalEntityId,
      externalEntityType,
      externalId,
      syncDirection = 'bidirectional',
      syncStatus = 'synced',
      metadata,
    } = args;

    return this.prisma.integrationEntityMapping.upsert({
      where: {
        clientId_provider_portalEntityType_portalEntityId: {
          clientId,
          provider,
          portalEntityType,
          portalEntityId,
        },
      },
      create: {
        clientId,
        provider,
        portalEntityType,
        portalEntityId,
        externalEntityType,
        externalId,
        syncDirection,
        syncStatus,
        lastSyncedAt: new Date(),
        metadata: metadata as Prisma.InputJsonValue ?? Prisma.JsonNull,
      },
      update: {
        externalId,
        externalEntityType,
        syncDirection,
        syncStatus,
        lastSyncedAt: new Date(),
        ...(metadata && { metadata: metadata as Prisma.InputJsonValue }),
      },
    });
  }

  async findByPortalId(
    clientId: string,
    provider: IntegrationProvider,
    portalEntityType: string,
    portalEntityId: string,
  ) {
    return this.prisma.integrationEntityMapping.findUnique({
      where: {
        clientId_provider_portalEntityType_portalEntityId: {
          clientId,
          provider,
          portalEntityType,
          portalEntityId,
        },
      },
    });
  }

  async findByExternalId(
    clientId: string,
    provider: IntegrationProvider,
    externalEntityType: string,
    externalId: string,
  ) {
    return this.prisma.integrationEntityMapping.findUnique({
      where: {
        clientId_provider_externalEntityType_externalId: {
          clientId,
          provider,
          externalEntityType,
          externalId,
        },
      },
    });
  }

  async findAllByType(
    clientId: string,
    provider: IntegrationProvider,
    portalEntityType: string,
  ) {
    return this.prisma.integrationEntityMapping.findMany({
      where: { clientId, provider, portalEntityType },
      orderBy: { lastSyncedAt: 'desc' },
    });
  }

  async markError(
    clientId: string,
    provider: IntegrationProvider,
    portalEntityType: string,
    portalEntityId: string,
    errorMeta?: Record<string, unknown>,
  ) {
    return this.prisma.integrationEntityMapping.updateMany({
      where: { clientId, provider, portalEntityType, portalEntityId },
      data: {
        syncStatus: 'error',
        ...(errorMeta && { metadata: errorMeta as Prisma.InputJsonValue }),
      },
    });
  }

  async markConflict(
    clientId: string,
    provider: IntegrationProvider,
    portalEntityType: string,
    portalEntityId: string,
  ) {
    return this.prisma.integrationEntityMapping.updateMany({
      where: { clientId, provider, portalEntityType, portalEntityId },
      data: { syncStatus: 'conflict' },
    });
  }

  async deleteMapping(
    clientId: string,
    provider: IntegrationProvider,
    portalEntityType: string,
    portalEntityId: string,
  ) {
    return this.prisma.integrationEntityMapping.deleteMany({
      where: { clientId, provider, portalEntityType, portalEntityId },
    });
  }

  async deleteMappingByExternalId(
    clientId: string,
    provider: IntegrationProvider,
    externalEntityType: string,
    externalId: string,
  ) {
    return this.prisma.integrationEntityMapping.deleteMany({
      where: { clientId, provider, externalEntityType, externalId },
    });
  }

  async findByStatus(
    clientId: string,
    provider: IntegrationProvider,
    syncStatus: SyncStatus,
  ) {
    return this.prisma.integrationEntityMapping.findMany({
      where: { clientId, provider, syncStatus },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
  }

  async upsertManyMappings(args: UpsertMappingArgs[]): Promise<number> {
    let count = 0;
    for (const arg of args) {
      try {
        await this.upsertMapping(arg);
        count++;
      } catch (err) {
        this.logger.warn({
          msg: 'entity_mapping_upsert_failed',
          clientId: arg.clientId,
          provider: arg.provider,
          portalEntityId: arg.portalEntityId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return count;
  }
}
