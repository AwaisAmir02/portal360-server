import { Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { EmailCenterController } from './email-center.controller';
import { EmailAccountsService } from './email-accounts.service';
import { EmailMessagesService } from './email-messages.service';
import { EmailTagsService } from './email-tags.service';
import { SharedMailboxesService } from './shared-mailboxes.service';
import { EmailTemplatesService } from './email-templates.service';
import { EmailSyncService } from './email-sync.service';
import { EmailRulesService } from './email-rules.service';

@Module({
  imports: [IntegrationsModule],
  controllers: [EmailCenterController],
  providers: [
    EmailAccountsService,
    EmailMessagesService,
    EmailTagsService,
    SharedMailboxesService,
    EmailTemplatesService,
    EmailSyncService,
    EmailRulesService,
  ],
  exports: [
    EmailAccountsService,
    EmailMessagesService,
    EmailTagsService,
    EmailSyncService,
  ],
})
export class EmailCenterModule {}
