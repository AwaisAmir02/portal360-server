import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { IntegrationProvider } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../redis/redis.service';
import { QUEUE_INTEGRATION_SYNC } from '../../../queue/queue.constants';
import type { IntegrationSyncJobData } from '../../../queue/processors/integration-sync.processor';
import { QuickbooksSyncService, QbSyncFrequency } from './quickbooks-sync.service';

const CRON_LOCK_TTL_SEC = 300;

@Injectable()
export class QuickbooksCronService {
  private readonly logger = new Logger(QuickbooksCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly syncService: QuickbooksSyncService,
    private readonly redis: RedisService,
    @Optional()
    @InjectQueue(QUEUE_INTEGRATION_SYNC)
    private readonly syncQueue?: Queue<IntegrationSyncJobData>,
  ) {}

  /** Every 30 minutes — Customer, Invoice, Vendor */
  @Cron('*/30 * * * *', { timeZone: 'Asia/Kolkata', name: 'qb_min30' })
  async runMin30(): Promise<void> {
    await this.runForAllClients('MIN_30');
  }

  /** Daily at 02:30 IST — Bill, Item, Account, Payment, CreditMemo, Purchase, PurchaseOrder, JournalEntry */
  @Cron('30 2 * * *', { timeZone: 'Asia/Kolkata', name: 'qb_daily' })
  async runDaily(): Promise<void> {
    await this.runForAllClients('DAILY');
  }

  /** Weekly Monday 03:30 IST — Department, Class, TaxCode, TaxRate, BillPayment, Employee */
  @Cron('30 3 * * 1', { timeZone: 'Asia/Kolkata', name: 'qb_weekly' })
  async runWeekly(): Promise<void> {
    await this.runForAllClients('WEEKLY');
  }

  private async runForAllClients(frequency: QbSyncFrequency): Promise<void> {
    const startedAt = Date.now();
    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        provider: 'QUICKBOOKS',
        status: { notIn: ['disconnected', 'needs_reauth'] },
        refreshTokenEnc: { not: null },
      },
      select: { clientId: true, connectedByUserId: true },
    });

    if (connections.length === 0) {
      this.logger.debug({ msg: `qb_cron_${frequency}_no_clients` });
      return;
    }

    this.logger.log({ msg: `qb_cron_${frequency}_start`, clientCount: connections.length });

    let success = 0;
    let failed = 0;
    let skipped = 0;

    for (let i = 0; i < connections.length; i++) {
      const { clientId, connectedByUserId } = connections[i];

      if (this.syncQueue) {
        // Enqueue with staggered delay to spread load across Intuit's API rate limits.
        // Stable jobId prevents duplicate queueing if the cron fires while a job is still pending.
        const jobId = `QUICKBOOKS:${clientId}:cron:${frequency}`;
        await this.syncQueue.add(
          'sync_QUICKBOOKS',
          {
            clientId,
            provider: IntegrationProvider.QUICKBOOKS,
            jobType: 'incremental',
            requestedByUserId: connectedByUserId ?? undefined,
            cronFrequency: frequency,
          } satisfies IntegrationSyncJobData,
          { jobId, delay: i * 2000, removeOnComplete: 500, removeOnFail: 1000 },
        );
        success++;
        continue;
      }

      // Fallback: inline sync with Redis lock when BullMQ is unavailable.
      const lockKey = `quickbooks:sync:lock:${clientId}`;
      const token = `cron:${Date.now()}`;
      const acquired = await this.redis.setNxEx(lockKey, CRON_LOCK_TTL_SEC, token);
      if (!acquired) {
        skipped++;
        this.logger.debug({ msg: 'qb_cron_lock_skip', clientId, frequency });
        continue;
      }

      try {
        await this.syncService.syncByFrequency(clientId, frequency);
        success++;
      } catch (err) {
        failed++;
        this.logger.warn({
          msg: `qb_cron_${frequency}_client_failed`,
          clientId,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        await this.redis.compareAndDelete(lockKey, token).catch(() => undefined);
      }
    }

    this.logger.log({
      msg: `qb_cron_${frequency}_done`,
      success,
      failed,
      skipped,
      durationMs: Date.now() - startedAt,
    });
  }
}
