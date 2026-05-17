import { Module, forwardRef } from '@nestjs/common';
import { ChatModule } from '../../chat/chat.module';
import { AzureOpenAiModule } from '../../common/services/azure-openai.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { BillingModule } from '../billing/billing.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { AutomationFacadeController } from './automation.facade.controller';
import { WorkflowAutomationController } from './workflow-automation.controller';
import { WorkflowAutomationService } from './workflow-automation.service';
import { ConditionEvaluatorService } from './engine/condition-evaluator.service';

@Module({
  imports: [
    AzureOpenAiModule,
    BillingModule,
    forwardRef(() => ChatModule),
    IntegrationsModule,
    MeetingsModule,
  ],
  controllers: [WorkflowAutomationController, AutomationFacadeController],
  providers: [ConditionEvaluatorService, WorkflowAutomationService],
  exports: [WorkflowAutomationService],
})
export class WorkflowAutomationModule {}
