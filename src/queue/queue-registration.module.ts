import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import {
  QUEUE_EMAIL,
  QUEUE_INTEGRATION_SYNC,
  QUEUE_NOTIFICATION,
  QUEUE_REMINDERS,
  QUEUE_TASK_RECURRENCE,
} from './queue.constants';

const defaultJobOptions = {
  attempts: 5,
  backoff: { type: 'exponential' as const, delay: 4000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

/** Registers BullMQ queue tokens app-wide (single registration; workers live in {@link QueueModule}). */
@Global()
@Module({
  imports: [
    BullModule.registerQueue({
      name: QUEUE_EMAIL,
      defaultJobOptions,
    }),
    BullModule.registerQueue({
      name: QUEUE_NOTIFICATION,
      defaultJobOptions,
    }),
    BullModule.registerQueue({
      name: QUEUE_INTEGRATION_SYNC,
      defaultJobOptions,
    }),
    BullModule.registerQueue({
      name: QUEUE_REMINDERS,
      defaultJobOptions,
    }),
    BullModule.registerQueue({
      name: QUEUE_TASK_RECURRENCE,
      defaultJobOptions,
    }),
  ],
  exports: [BullModule],
})
export class QueueRegistrationModule {}
