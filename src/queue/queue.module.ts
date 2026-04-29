import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { IntegrationsModule } from '../modules/integrations/integrations.module';
import { QueueRegistrationModule } from './queue-registration.module';
import { EmailProcessor } from './processors/email.processor';
import { IntegrationSyncProcessor } from './processors/integration-sync.processor';
import { NotificationProcessor } from './processors/notification.processor';
import { RemindersProcessor } from './processors/reminders.processor';
import { ChatModule } from '../chat/chat.module';
import { WorkflowAutomationModule } from '../modules/workflow-automation/workflow-automation.module';

@Module({
  imports: [
    QueueRegistrationModule,
    EmailModule,
    IntegrationsModule,
    ChatModule,
    WorkflowAutomationModule,
  ],
  providers: [EmailProcessor, NotificationProcessor, IntegrationSyncProcessor, RemindersProcessor],
})
export class QueueModule {}
