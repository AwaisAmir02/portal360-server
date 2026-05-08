import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AzureOpenAiModule } from '../../common/services/azure-openai.module';
import { StorageModule } from '../../storage/storage.module';
import { RedisModule } from '../../redis/redis.module';
import { EmailModule } from '../../email/email.module';

// Services
import { VerifimeService } from './services/verifime.service';
import { VerifimeOnboardingService } from './services/verifime-onboarding.service';
import { VerifimeAustracService } from './services/verifime-austrac.service';
import { VerifimeSettingsService } from './services/verifime-settings.service';
import { VerifimeScheduleService } from './services/verifime-schedule.service';
import { VerifimeNotificationService } from './services/verifime-notification.service';

// Controllers
import { VerifimeController } from './controllers/verifime.controller';
import { VerifimeOnboardingController } from './controllers/verifime-onboarding.controller';
import { VerifimeSettingsController } from './controllers/verifime-settings.controller';
import { VerifimeScheduleController } from './controllers/verifime-schedule.controller';
import { VerifimeWebhookController } from './controllers/verifime-webhook.controller';

// Scheduler
import { VerifimeScheduler } from './schedulers/verifime.scheduler';

@Module({
  imports: [
    PrismaModule,
    AzureOpenAiModule,
    StorageModule,
    RedisModule,
    EmailModule,
  ],
  controllers: [
    VerifimeController,
    VerifimeOnboardingController,
    VerifimeSettingsController,
    VerifimeScheduleController,
    VerifimeWebhookController,
  ],
  providers: [
    VerifimeService,
    VerifimeOnboardingService,
    VerifimeAustracService,
    VerifimeSettingsService,
    VerifimeScheduleService,
    VerifimeNotificationService,
    VerifimeScheduler,
  ],
  exports: [VerifimeService, VerifimeScheduleService],
})
export class VerifimeModule {}
