import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { XeroSyncService, SyncFrequency } from './xero-sync.service';
import { XeroLoggerService } from './xero-logger.service';

@Injectable()
export class XeroCronService {
  private readonly logger = new Logger(XeroCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly syncService: XeroSyncService,
    private readonly xeroLogger: XeroLoggerService,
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

    for (const { clientId, connectedByUserId } of connections) {
      try {
        await this.xeroLogger.logEvent({
          clientId,
          userId: connectedByUserId ?? undefined,
          event: 'SYNC_START',
          status: 'info',
          meta: { triggeredBy: 'cron', cronFrequency: frequency, cronJobName: `xero_${frequency.toLowerCase()}` },
        });

        await this.syncService.syncByFrequency(clientId, frequency);
        success++;

        await this.xeroLogger.logEvent({
          clientId,
          userId: connectedByUserId ?? undefined,
          event: 'SYNC_SUCCESS',
          status: 'success',
          syncStats: { durationMs: Date.now() - startedAt },
          meta: { triggeredBy: 'cron', cronFrequency: frequency, cronJobName: `xero_${frequency.toLowerCase()}` },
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
          meta: { triggeredBy: 'cron', cronFrequency: frequency, cronJobName: `xero_${frequency.toLowerCase()}` },
        });
      }
    }

    this.logger.log({
      msg: `xero_cron_${frequency}_done`,
      success,
      failed,
      durationMs: Date.now() - startedAt,
    });
  }
}
