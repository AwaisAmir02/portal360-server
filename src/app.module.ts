import { Module, type DynamicModule, type Type } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import type { RedisOptions } from 'ioredis';
import { WinstonModule } from 'nest-winston';
import * as winston from 'winston';
import { AppController } from './app.controller';
import { HealthService } from './health/health.service';
import configuration from './config/configuration';
import { validateEnv } from './config/env.validation';
import { isQueuesDisabled, isRedisCluster } from './config/runtime-flags';
import { bullMqConnectionFromResolved, createRedisClusterClient } from './config/redis-connection.util';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { SubscriptionPaymentGuard } from './common/guards/subscription-payment.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { RequestLoggingInterceptor } from './common/interceptors/request-logging.interceptor';
import { TransformResponseInterceptor } from './common/interceptors/transform-response.interceptor';
import { NotificationsModule } from './notifications/notifications.module';
import { TenantModule } from './tenant/tenant.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueueRegistrationModule } from './queue/queue-registration.module';
import { QueueModule } from './queue/queue.module';
import { QueueFallbackModule } from './queue/queue-fallback.module';
import { RedisModule } from './redis/redis.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { ClientModule } from './modules/client/client.module';
import { CrmModule } from './modules/crm/crm.module';
import { TeamModule } from './modules/team/team.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { UsersModule } from './modules/users/users.module';
import { WorksheetsModule } from './modules/worksheets/worksheets.module';
import { AdminModule } from './modules/admin/admin.module';
import { ChatModule } from './chat/chat.module';
import { CallsModule } from './calls/calls.module';
import { CommunicationModule } from './modules/communication/communication.module';
import { EmailCenterModule } from './modules/email-center/email-center.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { FeedbackModule } from './modules/feedback/feedback.module';
import { ExternalAccountModule } from './modules/external-account/external-account.module';
import { UserPersonalFilesModule } from './modules/user-personal-files/user-personal-files.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { PiIntelligenceModule } from './modules/pi-intelligence/pi-intelligence.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ESignModule } from './modules/signature/esign.module'
import { CrmV2Module } from './modules/crm-v2/crm-v2.module';
import { ComplianceLodgementModule } from './modules/compliance-lodgement/compliance-lodgement.module';
import { CrmActivitiesV2Module } from './modules/crm-activities-v2/crm-activities-v2.module';
import { CrmSettingsV2Module } from './modules/crm-settings-v2/crm-settings-v2.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { ChecklistTemplatesModule } from './modules/checklist-templates/checklist-templates.module';
import { TaskTemplatesModule } from './modules/task-templates/task-templates.module';
import { RemindersModule } from './modules/reminders/reminders.module';
import { MeetingsModule } from './modules/meetings/meetings.module';
import { StorageModule } from './storage/storage.module';
import { AiAssistantModule } from './modules/ai-assistant/ai-assistant.module';
import { WorkflowAutomationModule } from './modules/workflow-automation/workflow-automation.module';
import { ImportModule } from './modules/import/import.module';
import { VerifimeModule } from './modules/verifime/verifime.module';
import { ServiceCatalogueModule } from './modules/service-catalogue/service-catalogue.module';
import { ProposalsModule } from './modules/proposals/proposals.module';
import { TaskStatusesModule } from './modules/task-statuses/task-statuses.module';
import { LodgementsModule } from './modules/lodgements/lodgements.module';
import { BroadcastModule } from './modules/broadcast/broadcast.module';
import { ChatChannelsModule } from './modules/chat-channels/chat-channels.module';
import { TagsModule } from './modules/tags/tags.module';
import { AppVersionModule } from './modules/app-version/app-version.module';

const queuesDisabled = isQueuesDisabled();

const queueImports: (Type<unknown> | DynamicModule)[] = queuesDisabled
  ? []
  : [
      BullModule.forRootAsync({
        imports: [ConfigModule],
        inject: [ConfigService],
        useFactory: (cfg: ConfigService) => {
          const conn = cfg.getOrThrow<string | RedisOptions>(
            'redis.connection',
          );
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const connection: any = isRedisCluster()
            ? createRedisClusterClient(
                typeof conn === 'string'
                  ? conn
                  : (() => { throw new Error('REDIS_CLUSTER=true requires REDIS_URL'); })(),
              )
            : bullMqConnectionFromResolved(conn);
          return {
            connection,
            prefix: '{bull}',
          };
        },
      }),
      QueueRegistrationModule,
      QueueModule,
    ];

const queueSupportImports: (Type<unknown> | DynamicModule)[] = queuesDisabled
  ? [QueueFallbackModule]
  : queueImports;

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: cfg.get<number>('rateLimit.ttlMs') ?? 60_000,
            limit: cfg.get<number>('rateLimit.max') ?? 200,
          },
        ],
      }),
    }),
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate:
        process.env.NODE_ENV === 'test' ||
        process.env.SKIP_ENV_VALIDATION === '1'
          ? undefined
          : validateEnv,
    }),
    WinstonModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        transports: [
          new winston.transports.Console({
            level: cfg.get<string>('log.level') ?? 'info',
            format: winston.format.combine(
              winston.format.timestamp(),
              winston.format.errors({ stack: true }),
              winston.format.json(),
            ),
          }),
        ],
      }),
    }),
    ...queueSupportImports,
    RedisModule,
    TenantModule,
    PrismaModule,
    StorageModule,
    AiAssistantModule,
    NotificationsModule,
    ChatModule,
    CallsModule,
    AuthModule,
    UsersModule,
    ClientModule,
    TeamModule,
    TasksModule,
    ChecklistTemplatesModule,
    TaskTemplatesModule,
    WorksheetsModule,
    CrmModule,
    CrmV2Module,
    ComplianceLodgementModule,
    CrmActivitiesV2Module,
    CrmSettingsV2Module,
    BillingModule,
    AdminModule,
    IntegrationsModule,
    PiIntelligenceModule,
    CommunicationModule,
    EmailCenterModule,
    DashboardModule,
    ReportsModule,
    FeedbackModule,
    ESignModule,
    ApprovalsModule,
    ExternalAccountModule,
    UserPersonalFilesModule,
    RemindersModule,
    MeetingsModule,
    WorkflowAutomationModule,
    VerifimeModule,
    ServiceCatalogueModule,
    ProposalsModule,
    TaskStatusesModule,
    LodgementsModule,
    ImportModule,
    BroadcastModule,
    ChatChannelsModule,
    TagsModule,
    AppVersionModule,
  ],
  controllers: [AppController],
  providers: [
    HealthService,
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: RequestLoggingInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TransformResponseInterceptor },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: SubscriptionPaymentGuard },
  ],
})
export class AppModule {}
