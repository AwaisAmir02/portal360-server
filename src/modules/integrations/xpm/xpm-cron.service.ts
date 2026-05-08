import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { XpmSyncService } from './xpm-sync.service';

@Injectable()
export class XpmCronService {
  private readonly logger = new Logger(XpmCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly syncService: XpmSyncService,
  ) {}

  /** Every 6 hours — pull fresh Jobs, Clients, Staff, Tasks and last-365-day Time entries. */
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

    for (const { clientId } of connections) {
      try {
        await this.syncService.syncAll(clientId);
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
