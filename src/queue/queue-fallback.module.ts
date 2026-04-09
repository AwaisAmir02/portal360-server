import { Global, Logger, Module } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { JobsOptions, Queue } from 'bullmq';
import {
  QUEUE_EMAIL,
  QUEUE_INTEGRATION_SYNC,
  QUEUE_NOTIFICATION,
  QUEUE_REMINDERS,
} from './queue.constants';

type NoopQueue = Pick<Queue, 'name' | 'add'>;

function createNoopQueue(queueName: string): NoopQueue {
  const logger = new Logger(`NoopQueue:${queueName}`);
  return {
    name: queueName,
    async add(jobName: string, data: unknown, opts?: JobsOptions) {
      logger.warn(
        `Queue disabled; dropping job "${jobName}" on "${queueName}"`,
      );
      return {
        id: `noop-${queueName}-${Date.now()}`,
        name: jobName,
        data,
        opts,
      } as never;
    },
  };
}

const queueNames = [
  QUEUE_EMAIL,
  QUEUE_NOTIFICATION,
  QUEUE_INTEGRATION_SYNC,
  QUEUE_REMINDERS,
];

@Global()
@Module({
  providers: queueNames.map((queueName) => ({
    provide: getQueueToken(queueName),
    useFactory: () => createNoopQueue(queueName),
  })),
  exports: queueNames.map((queueName) => getQueueToken(queueName)),
})
export class QueueFallbackModule {}
