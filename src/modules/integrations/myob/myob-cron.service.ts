import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { IntegrationProvider } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../redis/redis.service';
import { QUEUE_INTEGRATION_SYNC } from '../../../queue/queue.constants';
import type { IntegrationSyncJobData } from '../../../queue/processors/integration-sync.processor';
import { MyobSyncService } from './myob-sync.service';

const CRON_LOCK_TTL_SEC = 600; // MYOB syncs are slower (OData + rate limits)

export type MyobSyncFrequency = 'MIN_30' | 'DAILY' | 'WEEKLY' | 'MONTHLY';

@Injectable()
export class MyobCronService {
  private readonly logger = new Logger(MyobCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly syncService: MyobSyncService,
    private readonly redis: RedisService,
    @Optional()
    @InjectQueue(QUEUE_INTEGRATION_SYNC)
    private readonly syncQueue?: Queue<IntegrationSyncJobData>,
  ) {}

  /** Every 30 minutes — Customers, Invoices */
  @Cron('*/30 * * * *', { timeZone: 'Asia/Kolkata', name: 'myob_min30' })
  async runMin30(): Promise<void> {
    await this.runForAllClients('MIN_30');
  }

  /** Daily at 03:00 IST — Bills, Accounts, TaxCodes, JournalTransactions */
  @Cron('0 3 * * *', { timeZone: 'Asia/Kolkata', name: 'myob_daily' })
  async runDaily(): Promise<void> {
    await this.runForAllClients('DAILY');
  }

  /** Weekly Monday 04:00 IST — Items, Employees */
  @Cron('0 4 * * 1', { timeZone: 'Asia/Kolkata', name: 'myob_weekly' })
  async runWeekly(): Promise<void> {
    await this.runForAllClients('WEEKLY');
  }

  /** Monthly 1st 05:00 IST — Reports (P&L Summary, Balance Sheet Summary, CompanyInfo) */
  @Cron('0 5 1 * *', { timeZone: 'Asia/Kolkata', name: 'myob_monthly' })
  async runMonthly(): Promise<void> {
    await this.runForAllClients('MONTHLY');
  }

  private async runForAllClients(frequency: MyobSyncFrequency): Promise<void> {
    const startedAt = Date.now();
    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        provider: 'MYOB',
        status: { notIn: ['disconnected', 'needs_reauth'] },
        refreshTokenEnc: { not: null },
      },
      select: { clientId: true, connectedByUserId: true },
    });

    if (connections.length === 0) {
      this.logger.debug({ msg: `myob_cron_${frequency}_no_clients` });
      return;
    }

    this.logger.log({ msg: `myob_cron_${frequency}_start`, clientCount: connections.length });

    let success = 0;
    let failed = 0;
    let skipped = 0;

    for (let i = 0; i < connections.length; i++) {
      const { clientId, connectedByUserId } = connections[i];

      if (this.syncQueue) {
        const jobId = `MYOB:${clientId}:cron:${frequency}`;
        await this.syncQueue.add(
          'sync_MYOB',
          {
            clientId,
            provider: IntegrationProvider.MYOB,
            jobType: 'incremental',
            requestedByUserId: connectedByUserId ?? undefined,
            cronFrequency: frequency,
          } satisfies IntegrationSyncJobData,
          { jobId, delay: i * 3000, removeOnComplete: 500, removeOnFail: 1000 },
        );
        success++;
        continue;
      }

      // Fallback: inline with Redis distributed lock
      const lockKey = `myob:sync:lock:${clientId}`;
      const token = `cron:${Date.now()}`;
      const acquired = await this.redis.setNxEx(lockKey, CRON_LOCK_TTL_SEC, token);
      if (!acquired) {
        skipped++;
        this.logger.debug({ msg: 'myob_cron_lock_skip', clientId, frequency });
        continue;
      }

      try {
        await this.syncService.syncFull(clientId);
        success++;
      } catch (err) {
        failed++;
        this.logger.warn({
          msg: `myob_cron_${frequency}_client_failed`,
          clientId,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        await this.redis.compareAndDelete(lockKey, token).catch(() => undefined);
      }
    }

    this.logger.log({
      msg: `myob_cron_${frequency}_done`,
      success,
      failed,
      skipped,
      durationMs: Date.now() - startedAt,
    });
  }
}
