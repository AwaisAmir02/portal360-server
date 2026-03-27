import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { IntegrationProvider } from '@prisma/client';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { decryptIntegrationSecret } from '../../common/crypto/integration-token.crypto';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { QUEUE_INTEGRATION_SYNC } from '../../queue/queue.constants';
import type { IntegrationSyncJobData } from '../../queue/processors/integration-sync.processor';
import { IntegrationsRepository } from './integrations.repository';
import { buildIntegrationRecordDetail } from './mapping/integration-detail.builder';
import { integrationDetailToDto } from './mapping/integration-detail.serialize';
import { mapSyncedPayloadToListSummary } from './mapping/synced-record-list.mapper';

/**
 * Shared catalog: list connections, disconnect, synced data, enqueue worker sync.
 * Provider-specific OAuth lives in {@link XeroIntegrationService}, {@link MyobIntegrationService}, etc.
 */
@Injectable()
export class IntegrationsService {
  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    @Optional()
    @InjectQueue(QUEUE_INTEGRATION_SYNC)
    private readonly syncQueue?: Queue<IntegrationSyncJobData>,
  ) {}

  private requireOwner(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client scope required');
    return actor.clientId;
  }

  async listForClient(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    return this.repo.findManyConnectionsForClient(clientId);
  }

  async disconnect(actor: AuthenticatedUser, provider: IntegrationProvider) {
    const clientId = this.requireOwner(actor);
    const deleted = await this.repo.deleteConnections(clientId, provider);
    return { disconnected: deleted.count > 0, provider };
  }

  async listSyncedRecords(
    actor: AuthenticatedUser,
    provider: IntegrationProvider,
    resourceType: string,
    page = 1,
    pageSize = 50,
  ) {
    const clientId = this.requireOwner(actor);
    const skip = Math.max(0, (page - 1) * pageSize);
    const [rows, total] = await this.repo.findSyncedRecordsPage(
      clientId,
      provider,
      resourceType,
      skip,
      Math.min(pageSize, 100),
    );
    const items = rows.map((row) => {
      const detail = buildIntegrationRecordDetail(
        provider,
        resourceType,
        row.externalId,
        row.payload,
      );
      return {
        id: row.id,
        externalId: row.externalId,
        payload: row.payload,
        syncedAt: row.syncedAt,
        updatedAt: row.updatedAt,
        summary: mapSyncedPayloadToListSummary(
          provider,
          resourceType,
          row.externalId,
          row.payload,
        ),
        detail: integrationDetailToDto(detail),
      };
    });
    return { items, total, page, pageSize };
  }

  getDecryptedAccessTokenForConnection(
    connectionId: string,
  ): Promise<string | null> {
    const key = this.config.get<string>('integrations.encryptionKey')?.trim();
    if (!key) return Promise.resolve(null);
    return this.repo.findConnectionById(connectionId).then((row) => {
      if (!row) return null;
      return decryptIntegrationSecret(row.accessTokenEnc, key);
    });
  }

  async enqueueSync(
    actor: AuthenticatedUser,
    provider: IntegrationProvider,
    jobType: 'full' | 'incremental',
  ) {
    if (!this.syncQueue) {
      throw new ServiceUnavailableException(
        'Background sync queue is not available (enable Redis/BullMQ or unset E2E_SKIP_QUEUES).',
      );
    }
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      provider,
    );
    if (!conn) {
      throw new NotFoundException(`No ${provider} connection for this client`);
    }
    const jobId = `${provider}:${clientId}:${randomUUID()}`;
    await this.syncQueue.add(
      `sync_${provider}`,
      {
        clientId,
        provider,
        jobType,
        requestedByUserId: actor.userId,
      },
      {
        jobId,
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    );
    return { queued: true, provider, jobType, jobId };
  }
}
