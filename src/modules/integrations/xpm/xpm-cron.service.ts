import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { IntegrationProvider } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { QUEUE_INTEGRATION_SYNC } from '../../../queue/queue.constants';
import type { IntegrationSyncJobData } from '../../../queue/processors/integration-sync.processor';
import { XpmSyncService } from './xpm-sync.service';
import { XpmGroupsService } from './xpm-groups.service';

@Injectable()
export class XpmCronService {
  private readonly logger = new Logger(XpmCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly syncService: XpmSyncService,
    private readonly groupsService: XpmGroupsService,
    @Optional()
    @InjectQueue(QUEUE_INTEGRATION_SYNC)
    private readonly syncQueue?: Queue<IntegrationSyncJobData>,
  ) {}

  /** Every 6 hours — pull fresh Jobs, Clients, Staff, Tasks, Time entries, and Groups. */
  @Cron('0 */6 * * *', { timeZone: 'Asia/Kolkata', name: 'xpm_6h' })
  async run6h(): Promise<void> {
    await this.runForAllClients();
  }

  private async runForAllClients(): Promise<void> {
    const startedAt = Date.now();
    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        provider: 'XPM',
        status: { notIn: ['disconnected', 'needs_reauth'] },
        refreshTokenEnc: { not: null },
      },
      select: { clientId: true },
    });

    if (!connections.length) {
      this.logger.debug({ msg: 'xpm_cron_no_clients' });
      return;
    }

    this.logger.log({ msg: 'xpm_cron_start', clientCount: connections.length });
    let success = 0;
    let failed = 0;

    for (let i = 0; i < connections.length; i++) {
      const { clientId } = connections[i];

      if (this.syncQueue) {
        // Stable jobId prevents a second job from queuing while one is already pending/active.
        const jobId = `xpm:${clientId}:cron`;
        await this.syncQueue.add(
          'sync_XPM',
          {
            clientId,
            provider: IntegrationProvider.XPM,
            jobType: 'full',
          } satisfies IntegrationSyncJobData,
          { jobId, delay: i * 2000, removeOnComplete: 500, removeOnFail: 1000 },
        );
        success++;
        continue;
      }

      // Fallback: inline sync with distributed lock when BullMQ is unavailable.
      try {
        const result = await this.syncService.syncAllLocked(clientId, 'cron');
        if (result === null) {
          this.logger.debug({ msg: 'xpm_cron_lock_skip', clientId });
          continue;
        }

        await this.groupsService.fetchAllGroups(clientId).catch((err) => {
          this.logger.warn({
            msg: 'xpm_cron_groups_failed',
            clientId,
            error: err instanceof Error ? err.message : String(err),
          });
        });

        success++;
      } catch (err) {
        failed++;
        this.logger.warn({
          msg: 'xpm_cron_client_failed',
          clientId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    this.logger.log({
      msg: 'xpm_cron_done',
      success,
      failed,
      durationMs: Date.now() - startedAt,
    });
  }
}
