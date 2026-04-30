import { Module } from '@nestjs/common';
import { WorkflowAutomationModule } from '../workflow-automation/workflow-automation.module';
import { CrmActivitiesV2Controller } from './crm-activities-v2.controller';
import { CrmActivitiesV2Service } from './crm-activities-v2.service';

@Module({
  imports: [WorkflowAutomationModule],
  controllers: [CrmActivitiesV2Controller],
  providers: [CrmActivitiesV2Service],
  exports: [CrmActivitiesV2Service],
})
export class CrmActivitiesV2Module {}
