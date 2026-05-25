import { Module } from '@nestjs/common';
import { WorkflowAutomationModule } from '../workflow-automation/workflow-automation.module';
import { EmailModule } from '../../email/email.module';
import { BillingModule } from '../billing/billing.module';
import { CrmV2Controller } from './crm-v2.controller';
import { CrmV2Service } from './crm-v2.service';
import { ComplianceLodgementModule } from '../compliance-lodgement/compliance-lodgement.module';

@Module({
  imports: [WorkflowAutomationModule, EmailModule, BillingModule, ComplianceLodgementModule],
  controllers: [CrmV2Controller],
  providers: [CrmV2Service],
  exports: [CrmV2Service],
})
export class CrmV2Module {}
