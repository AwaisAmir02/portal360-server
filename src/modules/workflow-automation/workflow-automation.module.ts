import { Module } from '@nestjs/common';
import { ChatModule } from '../../chat/chat.module';
import { AzureOpenAiModule } from '../../common/services/azure-openai.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { WorkflowAutomationController } from './workflow-automation.controller';
import { WorkflowAutomationService } from './workflow-automation.service';

@Module({
  imports: [AzureOpenAiModule, ChatModule, IntegrationsModule],
  controllers: [WorkflowAutomationController],
  providers: [WorkflowAutomationService],
  exports: [WorkflowAutomationService],
})
export class WorkflowAutomationModule {}
