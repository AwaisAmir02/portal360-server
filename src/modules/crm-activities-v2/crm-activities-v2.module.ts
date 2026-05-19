import { Module } from '@nestjs/common';
import { EmailModule } from '../../email/email.module';
import { WorkflowAutomationModule } from '../workflow-automation/workflow-automation.module';
import { CrmActivityAlertsJob } from './crm-activity-alerts.job';
import { CrmActivitiesV2Controller } from './crm-activities-v2.controller';
import { CrmActivitiesV2Service } from './crm-activities-v2.service';

@Module({
  imports: [WorkflowAutomationModule, EmailModule],
  controllers: [CrmActivitiesV2Controller],
  providers: [CrmActivitiesV2Service, CrmActivityAlertsJob],
  exports: [CrmActivitiesV2Service],
})
export class CrmActivitiesV2Module {}
