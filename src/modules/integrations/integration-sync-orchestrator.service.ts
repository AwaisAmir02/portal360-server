import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { IntegrationSyncJobData } from '../../queue/processors/integration-sync.processor';
import { DistributedLockService } from '../../tenant/distributed-lock.service';
import { IntegrationsRepository } from './integrations.repository';
import { MyobSyncService } from './myob/myob-sync.service';
import { QuickbooksSyncService } from './quickbooks/quickbooks-sync.service';
import { XeroSyncService, type SyncFrequency } from './xero/xero-sync.service';
import { XpmSyncService } from './xpm/xpm-sync.service';

// 3 minutes: short enough that a crashed Azure instance releases the lock quickly.
const SYNC_LOCK_TTL_SEC = 180;

@Injectable()
export class IntegrationSyncOrchestratorService {
  private readonly logger = new Logger(IntegrationSyncOrchestratorService.name);

  constructor(
    private readonly integrations: IntegrationsRepository,
    private readonly xeroSync: XeroSyncService,
    private readonly myobSync: MyobSyncService,
    private readonly quickbooksSync: QuickbooksSyncService,
    private readonly xpmSync: XpmSyncService,
    private readonly locks: DistributedLockService,
  ) {}

  async run(job: IntegrationSyncJobData): Promise<void> {
    const { clientId, provider, jobType } = job;
    const lockKey = `integration_sync:${clientId}:${provider}`;

    const outcome = await this.locks.tryWithLock(
      lockKey,
      SYNC_LOCK_TTL_SEC,
      async () => this.runLocked(job),
    );

    if (outcome === null) {
      this.logger.warn({
        msg: 'integration_sync_skipped_locked',
        clientId,
        provider,
        jobType,
      });
    }
  }

  private async runLocked(job: IntegrationSyncJobData): Promise<void> {
    const { clientId, provider, jobType, cronFrequency } = job;
    let runSummary: Record<string, unknown> = {};
    try {
      if (provider === 'XERO') {
        let summary: Awaited<ReturnType<XeroSyncService['syncFull']>>;
        if (cronFrequency) {
          await this.xeroSync.syncByFrequency(clientId, cronFrequency as SyncFrequency);
          summary = { resourceTypes: [], totalUpserts: 0, runSummary: { durationMs: 0, pagesFetched: 0, retryCount: 0, failedResources: [], practiceManager: {} } };
        } else {
          summary = jobType === 'incremental'
            ? await this.xeroSync.syncIncremental(clientId)
            : await this.xeroSync.syncFull(clientId);
        }
        this.logger.log({ msg: 'xero_sync_ok', clientId, ...summary });
        runSummary = summary.runSummary ?? {};
      } else if (provider === 'MYOB') {
        const summary = await this.myobSync.syncFull(clientId);
        this.logger.log({ msg: 'myob_sync_ok', clientId, ...summary });
      } else if (provider === 'QUICKBOOKS') {
        if (cronFrequency) {
          await this.quickbooksSync.syncByFrequency(
            clientId,
            cronFrequency as import('./quickbooks/quickbooks-sync.service').QbSyncFrequency,
          );
        } else {
          const summary = await this.quickbooksSync.syncFull(clientId);
          this.logger.log({ msg: 'quickbooks_sync_ok', clientId, ...summary });
        }
      } else if (provider === 'XPM') {
        await this.xpmSync.syncAll(clientId);
        this.logger.log({ msg: 'xpm_sync_ok', clientId });
      }
      await this.integrations.updateManyLastSync(clientId, provider, {
        lastSyncAt: new Date(),
        lastSyncError: null,
      });
      await this.integrations.patchConnectionMetadata(clientId, provider, {
        syncPolicy: { lastJobType: jobType },
        syncSummary: JSON.parse(JSON.stringify(runSummary)) as Prisma.InputJsonValue,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.integrations.updateManyLastSync(clientId, provider, {
        lastSyncError: message.slice(0, 2000),
      });
      this.logger.error({
        msg: 'integration_sync_error',
        clientId,
        provider,
        message,
      });
      throw err;
    }
  }
}
