import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { IntegrationProvider } from '@prisma/client';
import { IntegrationSyncOrchestratorService } from '../../modules/integrations/integration-sync-orchestrator.service';
import { PrismaClientManager } from '../../prisma/prisma-client.manager';
import { TenantContextService } from '../../tenant/tenant-context.service';
import { QUEUE_INTEGRATION_SYNC } from '../queue.constants';

export type IntegrationSyncJobData = {
  clientId: string;
  provider: IntegrationProvider;
  jobType: 'full' | 'incremental';
  requestedByUserId?: string;
  resourceScope?: string;
  cursorCheckpoint?: string;
  /** When set (Xero cron path), the orchestrator calls syncByFrequency instead of syncFull/syncIncremental. */
  cronFrequency?: string;
};

/**
 * Delegates to IntegrationSyncOrchestratorService (Xero/MYOB paginated sync; idempotent upserts).
 * BullMQ workers can scale horizontally for heavy tenants.
 */
@Processor(QUEUE_INTEGRATION_SYNC)
export class IntegrationSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(IntegrationSyncProcessor.name);

  constructor(
    private readonly orchestrator: IntegrationSyncOrchestratorService,
    private readonly prismaManager: PrismaClientManager,
    private readonly tenantContext: TenantContextService,
  ) {
    super();
  }

  async process(job: Job<IntegrationSyncJobData>): Promise<void> {
    const { clientId, provider, jobType } = job.data;
    const startedAt = Date.now();
    this.logger.log({
      msg: 'integration_sync_job',
      jobId: job.id,
      clientId,
      provider,
      jobType,
    });
    const prisma = await this.prismaManager.resolvePrismaForClient(clientId);
    await this.tenantContext.runAsync({ clientId, prisma }, () =>
      this.orchestrator.run(job.data),
    );
    this.logger.log({
      msg: 'integration_sync_done',
      jobId: job.id,
      clientId,
      provider,
      jobType,
      durationMs: Date.now() - startedAt,
    });
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error({
      msg: 'integration_sync_failed',
      jobId: job?.id,
      error: err.message,
    });
  }
}
