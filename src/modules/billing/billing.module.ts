import { Module } from '@nestjs/common';
import { EmailModule } from '../../email/email.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PlanLimitsService } from './plan-limits.service';
import { StripeBillingService } from './stripe-billing.service';
import { SubscriptionExpiryJob } from './subscription-expiry.job';

@Module({
  imports: [EmailModule],
  controllers: [BillingController],
  providers: [
    BillingService,
    StripeBillingService,
    SubscriptionExpiryJob,
    PlanLimitsService,
  ],
  exports: [PlanLimitsService],
})
export class BillingModule {}
