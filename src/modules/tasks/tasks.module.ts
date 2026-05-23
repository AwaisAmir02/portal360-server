import { Module, OnModuleInit } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { WorkflowAutomationModule } from '../workflow-automation/workflow-automation.module';
import { LodgementReminderJob } from './lodgement-reminder.job';
import { RecurringTasksJob } from './recurring-tasks.job';
import { SoftDeletePurgeJob } from './soft-delete-purge.job';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { RecurrenceService } from './recurrence.service';
import { RecurrenceProcessor } from './recurrence.processor';
import { InjectQueue } from '@nestjs/bullmq';
import { QUEUE_TASK_RECURRENCE } from '../../queue/queue.constants';
import { Queue } from 'bullmq';

@Module({
  imports: [BillingModule, WorkflowAutomationModule],
  controllers: [TasksController],
  providers: [
    TasksService,
    RecurringTasksJob,
    LodgementReminderJob,
    SoftDeletePurgeJob,
    RecurrenceService,
    RecurrenceProcessor,
  ],
  exports: [TasksService],
})
export class TasksModule implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_TASK_RECURRENCE) private readonly recurrenceQueue: Queue,
  ) {}

  async onModuleInit() {
    // Schedule the horizon rolling job to run nightly
    await this.recurrenceQueue.add(
      'roll-horizons',
      {},
      {
        repeat: {
          pattern: '0 2 * * *', // 2 AM every night
        },
        jobId: 'roll-horizons-nightly',
        removeOnComplete: true,
      },
    );
  }
}
