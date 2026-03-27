import { Injectable, Logger } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import type { IntegrationSyncJobData } from '../../queue/processors/integration-sync.processor';
import { IntegrationsRepository } from './integrations.repository';
import { MyobSyncService } from './myob/myob-sync.service';
import { QuickbooksSyncService } from './quickbooks/quickbooks-sync.service';
import { XeroSyncService } from './xero/xero-sync.service';

@Injectable()
export class IntegrationSyncOrchestratorService {
  private readonly logger = new Logger(IntegrationSyncOrchestratorService.name);

  constructor(
    private readonly integrations: IntegrationsRepository,
    private readonly xeroSync: XeroSyncService,
    private readonly myobSync: MyobSyncService,
    private readonly quickbooksSync: QuickbooksSyncService,
  ) {}

  async run(job: IntegrationSyncJobData): Promise<void> {
    const { clientId, provider } = job;
    try {
      if (provider === 'XERO') {
        const summary = await this.xeroSync.syncFull(clientId);
        this.logger.log({ msg: 'xero_sync_ok', clientId, ...summary });
      } else if (provider === 'MYOB') {
        const summary = await this.myobSync.syncFull(clientId);
        this.logger.log({ msg: 'myob_sync_ok', clientId, ...summary });
      } else if (provider === 'QUICKBOOKS') {
        const summary = await this.quickbooksSync.syncFull(clientId);
        this.logger.log({ msg: 'quickbooks_sync_ok', clientId, ...summary });
      }
      await this.integrations.updateManyLastSync(clientId, provider, {
        lastSyncAt: new Date(),
        lastSyncError: null,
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
