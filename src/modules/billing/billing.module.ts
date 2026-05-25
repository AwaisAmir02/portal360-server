import { Module } from '@nestjs/common';
import { EmailModule } from '../../email/email.module';
import { RedisModule } from '../../redis/redis.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { BillingController } from './billing.controller';
import { TaskBillingController } from './task-billing.controller';
import { BillingService } from './billing.service';
import { TaskBillingService } from './task-billing.service';
import { PlanLimitsService } from './plan-limits.service';
import { StripeBillingService } from './stripe-billing.service';
import { StripeCatalogSyncService } from './stripe-catalog-sync.service';
import { StripePlatformConfigService } from './stripe-platform-config.service';
import { SubscriptionExpiryJob } from './subscription-expiry.job';

@Module({
  imports: [EmailModule, IntegrationsModule, RedisModule],
  controllers: [BillingController, TaskBillingController],
  providers: [
    BillingService,
    TaskBillingService,
    StripeBillingService,
    StripeCatalogSyncService,
    StripePlatformConfigService,
    SubscriptionExpiryJob,
    PlanLimitsService,
  ],
  exports: [PlanLimitsService, StripePlatformConfigService, StripeCatalogSyncService],
})
export class BillingModule {}
