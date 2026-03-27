import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { IntegrationProvider } from '@prisma/client';
import { IntegrationSyncOrchestratorService } from '../../modules/integrations/integration-sync-orchestrator.service';
import { QUEUE_INTEGRATION_SYNC } from '../queue.constants';

export type IntegrationSyncJobData = {
  clientId: string;
  provider: IntegrationProvider;
  jobType: 'full' | 'incremental';
  requestedByUserId?: string;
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
  ) {
    super();
  }

  async process(job: Job<IntegrationSyncJobData>): Promise<void> {
    const { clientId, provider, jobType } = job.data;
    this.logger.log({
      msg: 'integration_sync_job',
      jobId: job.id,
      clientId,
      provider,
      jobType,
    });
    await this.orchestrator.run(job.data);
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
