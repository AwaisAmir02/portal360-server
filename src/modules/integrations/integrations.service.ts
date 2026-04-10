import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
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
import { IntegrationSyncOrchestratorService } from './integration-sync-orchestrator.service';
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
    private readonly syncOrchestrator: IntegrationSyncOrchestratorService,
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
    options?: {
      q?: string;
      sortBy?: 'updatedAt' | 'label' | 'status' | 'amount';
      sortDir?: 'asc' | 'desc';
    },
  ) {
    const clientId = this.requireOwner(actor);
    const limit = Math.min(pageSize, 100);
    const skip = Math.max(0, (page - 1) * limit);
    const q = options?.q?.trim().toLowerCase();
    const sortBy = options?.sortBy ?? 'updatedAt';
    const sortDir = options?.sortDir ?? 'desc';
    const needsInMemory =
      Boolean(q) || sortBy !== 'updatedAt' || sortDir !== 'desc';

    const mapRow = (row: {
      id: string;
      externalId: string;
      payload: unknown;
      syncedAt: Date;
      updatedAt: Date;
    }) => {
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
    };

    if (!needsInMemory) {
      const [rows, total] = await this.repo.findSyncedRecordsPage(
        clientId,
        provider,
        resourceType,
        skip,
        limit,
      );
      return { items: rows.map((r) => mapRow(r)), total, page, pageSize: limit };
    }

    const all = await this.repo.findSyncedRecordsAll(clientId, provider, resourceType);
    const mapped = all.map((r) => mapRow(r));
    const filtered = q
      ? mapped.filter((row) => {
          const hay = [
            row.summary.label,
            row.summary.sublabel,
            row.summary.status,
            row.externalId,
            row.detail?.xeroContact?.name,
            row.detail?.xeroContact?.email,
            row.detail?.xeroInvoice?.invoiceNumber,
            row.detail?.xeroInvoice?.contact?.name,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        })
      : mapped;

    filtered.sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;
      if (sortBy === 'label') {
        return (
          (a.summary.label ?? '').localeCompare(b.summary.label ?? '', undefined, {
            sensitivity: 'base',
          }) * dir
        );
      }
      if (sortBy === 'status') {
        return (
          (a.summary.status ?? '').localeCompare(b.summary.status ?? '', undefined, {
            sensitivity: 'base',
          }) * dir
        );
      }
      if (sortBy === 'amount') {
        return (((a.summary.amount ?? 0) - (b.summary.amount ?? 0)) * dir);
      }
      return ((a.updatedAt.getTime() - b.updatedAt.getTime()) * dir);
    });

    const total = filtered.length;
    const items = filtered.slice(skip, skip + limit);
    return { items, total, page, pageSize: limit };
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
    options?: { resourceScope?: string; cursorCheckpoint?: string },
  ) {
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      provider,
    );
    if (!conn) {
      throw new NotFoundException(`No ${provider} connection for this client`);
    }
    await this.repo.patchConnectionMetadata(clientId, provider, {
      syncPolicy: {
        model: 'portal_master',
        lastRequestedJobType: jobType,
        resourceScope: options?.resourceScope ?? null,
      },
      checkpoints: {
        cursor: options?.cursorCheckpoint ?? null,
      },
    });

    if (this.syncQueue) {
      const jobId = `${provider}:${clientId}:${randomUUID()}`;
      await this.syncQueue.add(
        `sync_${provider}`,
        {
          clientId,
          provider,
          jobType,
          requestedByUserId: actor.userId,
          resourceScope: options?.resourceScope,
          cursorCheckpoint: options?.cursorCheckpoint,
        },
        {
          jobId,
          removeOnComplete: 500,
          removeOnFail: 1000,
        },
      );
      return { queued: true, ranInline: false, provider, jobType, jobId };
    }

    /** Dev / no-Redis: same path as post-OAuth initial sync — run full sync in-process. */
    await this.syncOrchestrator.run({
      clientId,
      provider,
      jobType,
      requestedByUserId: actor.userId,
      resourceScope: options?.resourceScope,
      cursorCheckpoint: options?.cursorCheckpoint,
    });
    return { queued: false, ranInline: true, provider, jobType };
  }
}
