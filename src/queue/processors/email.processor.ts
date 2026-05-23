import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { EmailService } from '../../email/email.service';
import { QUEUE_EMAIL } from '../queue.constants';

export type EmailJobData = {
  to: string;
  subject: string;
  template: string;
  payload: Record<string, unknown>;
  /** Optional tenant ID forwarded to EmailService for automatic branding resolution. */
  clientId?: string | null;
};

@Processor(QUEUE_EMAIL)
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);
  constructor(private readonly emailService: EmailService) {
    super();
  }

  async process(job: Job<EmailJobData>, _token?: string): Promise<void> {
    const { to, subject, template, payload, clientId } = job.data;
    await this.emailService.sendTemplateEmail({
      to,
      subject,
      template,
      payload,
      clientId,
    });
    this.logger.log({
      msg: 'email_job_processed',
      jobId: job.id,
      to,
      subject,
      template,
      clientId,
    });
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error({
      msg: 'email_job_failed',
      jobId: job?.id,
      error: err.message,
      attemptsMade: job?.attemptsMade,
    });
  }
}
