import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { WorkflowAutomationModule } from '../workflow-automation/workflow-automation.module';
import { AzureOpenAiModule } from '../../common/services/azure-openai.module';
import { RedisModule } from '../../redis/redis.module';
import { EmailCenterController } from './email-center.controller';
import { EmailAccountsService } from './email-accounts.service';
import { EmailMessagesService } from './email-messages.service';
import { EmailTagsService } from './email-tags.service';
import { SharedMailboxesService } from './shared-mailboxes.service';
import { EmailTemplatesService } from './email-templates.service';
import { EmailSyncService } from './email-sync.service';
import { EmailRulesService } from './email-rules.service';
import { EmailScheduledDispatchJob } from './email-scheduled-dispatch.job';
import { EmailWebhookService } from './email-webhook.service';
import { EmailRealtimeSyncCronJob } from './email-realtime-sync.job';

@Module({
  imports: [IntegrationsModule, WorkflowAutomationModule, AzureOpenAiModule, RedisModule],
  controllers: [EmailCenterController],
  providers: [
    EmailAccountsService,
    EmailMessagesService,
    EmailTagsService,
    SharedMailboxesService,
    EmailTemplatesService,
    EmailSyncService,
    EmailRulesService,
    EmailScheduledDispatchJob,
    EmailWebhookService,
    EmailRealtimeSyncCronJob,
  ],
  exports: [
    EmailAccountsService,
    EmailMessagesService,
    EmailTagsService,
    EmailSyncService,
    EmailWebhookService,
  ],
})
export class EmailCenterModule {}

