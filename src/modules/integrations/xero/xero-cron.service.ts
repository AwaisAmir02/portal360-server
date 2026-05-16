import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { IntegrationProvider } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../redis/redis.service';
import { QUEUE_INTEGRATION_SYNC } from '../../../queue/queue.constants';
import type { IntegrationSyncJobData } from '../../../queue/processors/integration-sync.processor';
import { XeroSyncService, SyncFrequency } from './xero-sync.service';
import { XeroLoggerService } from './xero-logger.service';

const CRON_LOCK_TTL_SEC = 300;

@Injectable()
export class XeroCronService {
  private readonly logger = new Logger(XeroCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly syncService: XeroSyncService,
    private readonly xeroLogger: XeroLoggerService,
    private readonly redis: RedisService,
    @Optional()
    @InjectQueue(QUEUE_INTEGRATION_SYNC)
    private readonly syncQueue?: Queue<IntegrationSyncJobData>,
  ) {}

  /** Every 30 minutes — Contacts, Invoices, Organisation */
  @Cron('*/30 * * * *', { timeZone: 'Asia/Kolkata', name: 'xero_min30' })
  async runMin30(): Promise<void> {
    await this.runForAllClients('MIN_30');
  }

  /** Daily at 02:00 — BankTransactions, Payments, Receipts, CreditNotes, etc. */
  @Cron('0 2 * * *', { timeZone: 'Asia/Kolkata', name: 'xero_daily' })
  async runDaily(): Promise<void> {
    await this.runForAllClients('DAILY');
  }

  /** Weekly Monday 03:00 — BatchPayments, Items, ManualJournals, Quotes */
  @Cron('0 3 * * 1', { timeZone: 'Asia/Kolkata', name: 'xero_weekly' })
  async runWeekly(): Promise<void> {
    await this.runForAllClients('WEEKLY');
  }

  /** Monthly 1st 04:00 — Accounts, Budgets, Reports, TaxRates, Users, etc. */
  @Cron('0 4 1 * *', { timeZone: 'Asia/Kolkata', name: 'xero_monthly' })
  async runMonthly(): Promise<void> {
    await this.runForAllClients('MONTHLY');
  }

  /** Yearly 1 Jan 05:00 — Currencies */
  @Cron('0 5 1 1 *', { timeZone: 'Asia/Kolkata', name: 'xero_yearly' })
  async runYearly(): Promise<void> {
    await this.runForAllClients('YEARLY');
  }

  private async runForAllClients(frequency: SyncFrequency): Promise<void> {
    const startedAt = Date.now();
    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        provider: 'XERO',
        status: { notIn: ['disconnected', 'needs_reauth'] },
        refreshTokenEnc: { not: null },
      },
      select: { clientId: true, connectedByUserId: true },
    });

    if (connections.length === 0) {
      this.logger.debug({ msg: `xero_cron_${frequency}_no_clients` });
      return;
    }

    this.logger.log({
      msg: `xero_cron_${frequency}_start`,
      clientCount: connections.length,
    });

    let success = 0;
    let failed = 0;
    let skipped = 0;

    for (let i = 0; i < connections.length; i++) {
      const { clientId, connectedByUserId } = connections[i];

      if (this.syncQueue) {
        // Enqueue with staggered delay to spread load across Xero's API limits.
        // Stable jobId prevents duplicate queueing if the cron fires while a job is still pending.
        const jobId = `XERO:${clientId}:cron:${frequency}`;
        await this.syncQueue.add(
          'sync_XERO',
          {
            clientId,
            provider: IntegrationProvider.XERO,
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
      const lockKey = `xero:sync:lock:${clientId}`;
      const token = `cron:${Date.now()}`;
      const acquired = await this.redis.setNxEx(lockKey, CRON_LOCK_TTL_SEC, token);
      if (!acquired) {
        skipped++;
        this.logger.debug({ msg: 'xero_cron_lock_skip', clientId, frequency });
        continue;
      }

      try {
        await this.xeroLogger.logEvent({
          clientId,
          userId: connectedByUserId ?? undefined,
          event: 'SYNC_START',
          status: 'info',
          meta: { triggeredBy: 'cron', cronFrequency: frequency },
        });

        await this.syncService.syncByFrequency(clientId, frequency);
        success++;

        await this.xeroLogger.logEvent({
          clientId,
          userId: connectedByUserId ?? undefined,
          event: 'SYNC_SUCCESS',
          status: 'success',
          syncStats: { durationMs: Date.now() - startedAt },
          meta: { triggeredBy: 'cron', cronFrequency: frequency },
        });
      } catch (err) {
        failed++;
        this.logger.warn({
          msg: `xero_cron_${frequency}_client_failed`,
          clientId,
          error: err instanceof Error ? err.message : String(err),
        });

        await this.xeroLogger.logEvent({
          clientId,
          userId: connectedByUserId ?? undefined,
          event: 'SYNC_FAILED',
          status: 'failed',
          error: err,
          syncStats: { durationMs: Date.now() - startedAt },
          meta: { triggeredBy: 'cron', cronFrequency: frequency },
        });
      } finally {
        await this.redis.compareAndDelete(lockKey, token).catch(() => undefined);
      }
    }

    this.logger.log({
      msg: `xero_cron_${frequency}_done`,
      success,
      failed,
      skipped,
      durationMs: Date.now() - startedAt,
    });
  }
}
