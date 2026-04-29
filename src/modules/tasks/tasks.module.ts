import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { WorkflowAutomationModule } from '../workflow-automation/workflow-automation.module';
import { LodgementReminderJob } from './lodgement-reminder.job';
import { RecurringTasksJob } from './recurring-tasks.job';
import { SoftDeletePurgeJob } from './soft-delete-purge.job';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

@Module({
  imports: [BillingModule, WorkflowAutomationModule],
  controllers: [TasksController],
  providers: [
    TasksService,
    RecurringTasksJob,
    LodgementReminderJob,
    SoftDeletePurgeJob,
  ],
  exports: [TasksService],
})
export class TasksModule {}
