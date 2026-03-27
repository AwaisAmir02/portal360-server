import { Module } from '@nestjs/common';
import { LodgementReminderJob } from './lodgement-reminder.job';
import { RecurringTasksJob } from './recurring-tasks.job';
import { SoftDeletePurgeJob } from './soft-delete-purge.job';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

@Module({
  controllers: [TasksController],
  providers: [
    TasksService,
    RecurringTasksJob,
    LodgementReminderJob,
    SoftDeletePurgeJob,
  ],
})
export class TasksModule {}
