import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { QuickbooksSyncService, QbSyncFrequency } from './quickbooks-sync.service';

@Injectable()
export class QuickbooksCronService {
  private readonly logger = new Logger(QuickbooksCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly syncService: QuickbooksSyncService,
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
      select: { clientId: true },
    });

    if (connections.length === 0) {
      this.logger.debug({ msg: `qb_cron_${frequency}_no_clients` });
      return;
    }

    this.logger.log({ msg: `qb_cron_${frequency}_start`, clientCount: connections.length });

    let success = 0;
    let failed = 0;

    for (const { clientId } of connections) {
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
      }
    }

    this.logger.log({
      msg: `qb_cron_${frequency}_done`,
      success,
      failed,
      durationMs: Date.now() - startedAt,
    });
  }
}
