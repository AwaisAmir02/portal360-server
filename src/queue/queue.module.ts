import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { IntegrationsModule } from '../modules/integrations/integrations.module';
import { QueueRegistrationModule } from './queue-registration.module';
import { EmailProcessor } from './processors/email.processor';
import { IntegrationSyncProcessor } from './processors/integration-sync.processor';
import { NotificationProcessor } from './processors/notification.processor';

@Module({
  imports: [QueueRegistrationModule, EmailModule, IntegrationsModule],
  providers: [EmailProcessor, NotificationProcessor, IntegrationSyncProcessor],
})
export class QueueModule {}
