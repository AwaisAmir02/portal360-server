import { Global, Logger, Module } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { JobsOptions, Queue } from 'bullmq';
import {
  QUEUE_EMAIL,
  QUEUE_INTEGRATION_SYNC,
  QUEUE_NOTIFICATION,
  QUEUE_REMINDERS,
  QUEUE_TASK_RECURRENCE,
} from './queue.constants';
import { EmailModule } from '../email/email.module';
import { EmailService } from '../email/email.service';

type NoopQueue = Pick<Queue, 'name' | 'add'>;

/** For non-email queues — silently drops jobs when Redis is disabled. */
function createDropNoopQueue(queueName: string): NoopQueue {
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

/** For email queue — sends directly via EmailService instead of dropping. */
function createEmailNoopQueue(emailService: EmailService): NoopQueue {
  const logger = new Logger(`NoopQueue:${QUEUE_EMAIL}`);
  return {
    name: QUEUE_EMAIL,
    async add(
      jobName: string,
      data: {
        to: string;
        subject: string;
        template: string;
        payload: Record<string, unknown>;
        clientId?: string | null;
      },
      _opts?: JobsOptions,
    ) {
      logger.log(
        `Queue disabled; sending email job "${jobName}" directly via EmailService`,
      );
      try {
        await emailService.sendTemplateEmail({
          to: data.to,
          subject: data.subject,
          template: data.template,
          payload: data.payload,
          clientId: data.clientId,
        });
      } catch (err) {
        logger.error(
          `Direct email send failed for job "${jobName}": ${(err as Error).message}`,
        );
      }
      return {
        id: `noop-email-${Date.now()}`,
        name: jobName,
        data,
      } as never;
    },
  };
}

const dropQueueNames = [
  QUEUE_NOTIFICATION,
  QUEUE_INTEGRATION_SYNC,
  QUEUE_REMINDERS,
  QUEUE_TASK_RECURRENCE,
];

@Global()
@Module({
  imports: [EmailModule],
  providers: [
    // Email queue — forwards to EmailService directly
    {
      provide: getQueueToken(QUEUE_EMAIL),
      useFactory: (emailService: EmailService) =>
        createEmailNoopQueue(emailService),
      inject: [EmailService],
    },
    // All other queues — silent drop
    ...dropQueueNames.map((queueName) => ({
      provide: getQueueToken(queueName),
      useFactory: () => createDropNoopQueue(queueName),
    })),
  ],
  exports: [
    getQueueToken(QUEUE_EMAIL),
    ...dropQueueNames.map((name) => getQueueToken(name)),
  ],
})
export class QueueFallbackModule {}
