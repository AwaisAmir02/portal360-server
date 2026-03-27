import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BillingService } from './billing.service';

@Injectable()
export class SubscriptionExpiryJob {
  private readonly logger = new Logger(SubscriptionExpiryJob.name);

  constructor(private readonly billingService: BillingService) {}

  @Cron(CronExpression.EVERY_DAY_AT_1AM)
  async handleDailyExpirySweep() {
    const result = await this.billingService.processExpiryJobs();
    this.logger.log({
      msg: 'subscription_expiry_job_ran',
      ...result,
    });
  }
}
