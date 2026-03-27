import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { RedisService } from '../../redis/redis.service';
import { QUEUE_NOTIFICATION } from '../queue.constants';

export type NotificationJobData = {
  event?: string;
  title: string;
  body: string;
  clientId?: string | null;
  userId?: string | null;
  meta?: Record<string, unknown>;
};

@Processor(QUEUE_NOTIFICATION)
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(private readonly redis: RedisService) {
    super();
  }

  async process(job: Job<NotificationJobData>, _token?: string): Promise<void> {
    const { title, body, clientId, userId, meta, event } = job.data;
    await this.redis.publishWs({
      event: event ?? 'notification',
      clientId,
      userId,
      payload: {
        title,
        body,
        event: event ?? 'notification',
        meta: meta ?? {},
      },
    });
    this.logger.log({
      msg: 'notification_job_published',
      jobId: job.id,
      clientId,
      userId,
    });
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error({
      msg: 'notification_job_failed',
      jobId: job?.id,
      error: err.message,
      attemptsMade: job?.attemptsMade,
    });
  }
}
