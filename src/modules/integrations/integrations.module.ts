import { Module } from '@nestjs/common';
import { IntegrationTokenRefreshJob } from './integration-token-refresh.job';
import { IntegrationOAuthStateService } from './integration-oauth-state.service';
import { IntegrationSyncOrchestratorService } from './integration-sync-orchestrator.service';
import { IntegrationTokenService } from './integration-token.service';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsRepository } from './integrations.repository';
import { IntegrationSyncLogService } from './integration-sync-log.service';
import { IntegrationEntityMappingService } from './integration-entity-mapping.service';
import { IntegrationsService } from './integrations.service';
import { MyobIntegrationController } from './myob/myob.controller';
import { MyobIntegrationService } from './myob/myob-integration.service';
import { MyobOAuthService } from './myob/myob-oauth.service';
import { MyobRepository } from './myob/myob.repository';
import { MyobCompanyRepository } from './myob/myob-company.repository';
import { MyobSyncService } from './myob/myob-sync.service';
import { MyobPushService } from './myob/myob-push.service';
import { MyobCronService } from './myob/myob-cron.service';
import { MyobWebhookService } from './myob/myob-webhook.service';
import { MyobDashboardService } from './myob/myob-dashboard.service';
import { MyobDashboardController } from './myob/myob-dashboard.controller';
import { QuickbooksIntegrationController } from './quickbooks/quickbooks.controller';
import { QuickbooksWebhookController } from './quickbooks/quickbooks-webhook.controller';
import { QuickbooksDashboardController } from './quickbooks/quickbooks-dashboard.controller';
import { QuickbooksIntegrationService } from './quickbooks/quickbooks-integration.service';
import { QuickbooksOAuthService } from './quickbooks/quickbooks-oauth.service';
import { QuickbooksRepository } from './quickbooks/quickbooks.repository';
import { QuickbooksCompanyRepository } from './quickbooks/quickbooks-company.repository';
import { QuickbooksSyncService } from './quickbooks/quickbooks-sync.service';
import { QuickbooksCronService } from './quickbooks/quickbooks-cron.service';
import { QuickbooksWebhookService } from './quickbooks/quickbooks-webhook.service';
import { QuickBooksPushService } from './quickbooks/quickbooks-push.service';
import { QuickbooksDashboardService } from './quickbooks/quickbooks-dashboard.service';
import { VerifymyController } from './verifymy/verifymy.controller';
import { VerifymyService } from './verifymy/verifymy.service';
import { EmailInboxController } from './email/email-inbox.controller';
import { EmailInboxService } from './email/email-inbox.service';
import { EmailSendController } from './email/email-send.controller';
import { EmailSendService } from './email/email-send.service';
import { ScheduledMessageDispatchJob } from './email/scheduled-message-dispatch.job';
import { GmailIntegrationController } from './email/gmail.controller';
import { GmailIntegrationService } from './email/gmail-integration.service';
import { GmailOAuthService } from './email/gmail-oauth.service';
import {
  LegacyV2EmailOAuthController,
  LegacyV2EmailOAuthLowerController,
} from './email/legacy-v2-email-oauth.controller';
import { OutlookIntegrationController } from './email/outlook.controller';
import { OutlookIntegrationService } from './email/outlook-integration.service';
import { OutlookOAuthService } from './email/outlook-oauth.service';
// XPM
import { XpmController } from './xpm/xpm.controller';
import { XpmIntegrationService } from './xpm/xpm-integration.service';
import { XpmOAuthService } from './xpm/xpm-oauth.service';
import { XpmRepository } from './xpm/xpm.repository';
import { XpmSyncService } from './xpm/xpm-sync.service';
import { XpmCronService } from './xpm/xpm-cron.service';
import { XpmPushService } from './xpm/xpm-push.service';
import { XpmGroupsService } from './xpm/xpm-groups.service';
// Xero
import { XeroIntegrationController } from './xero/xero.controller';
import { XeroOAuthRootController } from './xero/xero-oauth-root.controller';
import { XeroWebhookController } from './xero/xero-webhook.controller';
import { XeroIntegrationService } from './xero/xero-integration.service';
import { XeroOAuthService } from './xero/xero-oauth.service';
import { XeroPracticeManagerSyncService } from './xero/xero-practice-manager-sync.service';
import { XeroRepository } from './xero/xero.repository';
import { XeroCompanyRepository } from './xero/xero-company.repository';
import { XeroSyncService } from './xero/xero-sync.service';
import { XeroCronService } from './xero/xero-cron.service';
import { XeroLoggerService } from './xero/xero-logger.service';
import { XeroWebhookService } from './xero/xero-webhook.service';
import { XeroTokenGuard } from './xero/guards/xero-token.guard';
import { XeroPushService } from './xero/xero-push.service';
import { XeroDashboardController } from './xero/xero-dashboard.controller';
import { XeroDashboardService } from './xero/xero-dashboard.service';
import { XeroPLReportService } from './xero/xero-pl-report.service';
import { XeroBSReportService } from './xero/xero-bs-report.service';
import { XeroTxReportService } from './xero/xero-tx-report.service';
import { XeroSnapshotService } from './xero/xero-snapshot.service';
import { XeroConfigService } from './xero/xero-config.service';
import { IntegrationNotificationService } from './integration-notification.service';
import { IntegrationOffboardingService } from './integration-offboarding.service';

@Module({
  controllers: [
    IntegrationsController,
    XeroOAuthRootController,
    XeroIntegrationController,
    XeroDashboardController,
    XeroWebhookController,
    MyobIntegrationController,
    MyobDashboardController,
    QuickbooksIntegrationController,
    QuickbooksWebhookController,
    QuickbooksDashboardController,
    GmailIntegrationController,
    LegacyV2EmailOAuthController,
    LegacyV2EmailOAuthLowerController,
    OutlookIntegrationController,
    EmailSendController,
    EmailInboxController,
    VerifymyController,
    XpmController,
  ],
  providers: [
    IntegrationsRepository,
    IntegrationsService,
    IntegrationSyncLogService,
    IntegrationEntityMappingService,
    // Xero
    XeroConfigService,
    XeroIntegrationService,
    XeroOAuthService,
    XeroRepository,
    XeroCompanyRepository,
    XeroPracticeManagerSyncService,
    XeroSyncService,
    XeroCronService,
    XeroLoggerService,
    XeroWebhookService,
    XeroTokenGuard,
    XeroPushService,
    XeroDashboardService,
    XeroPLReportService,
    XeroBSReportService,
    XeroTxReportService,
    XeroSnapshotService,
    // MYOB
    MyobIntegrationService,
    MyobOAuthService,
    MyobRepository,
    MyobCompanyRepository,
    MyobSyncService,
    MyobPushService,
    MyobCronService,
    MyobWebhookService,
    MyobDashboardService,
    // QuickBooks
    QuickbooksIntegrationService,
    QuickbooksOAuthService,
    QuickbooksRepository,
    QuickbooksCompanyRepository,
    QuickbooksSyncService,
    QuickbooksCronService,
    QuickbooksWebhookService,
    QuickBooksPushService,
    QuickbooksDashboardService,
    // Email
    GmailOAuthService,
    GmailIntegrationService,
    OutlookOAuthService,
    OutlookIntegrationService,
    EmailSendService,
    EmailInboxService,
    ScheduledMessageDispatchJob,
    // XPM
    XpmIntegrationService,
    XpmOAuthService,
    XpmRepository,
    XpmSyncService,
    XpmCronService,
    XpmPushService,
    XpmGroupsService,
    // Other
    IntegrationNotificationService,
    IntegrationOffboardingService,
    VerifymyService,
    IntegrationOAuthStateService,
    IntegrationTokenService,
    IntegrationSyncOrchestratorService,
    IntegrationTokenRefreshJob,
  ],
  exports: [
    IntegrationsService,
    IntegrationOAuthStateService,
    IntegrationSyncOrchestratorService,
    IntegrationTokenService,
    EmailSendService,
    GmailOAuthService,
    OutlookOAuthService,
    GmailIntegrationService,
    OutlookIntegrationService,
    XeroTokenGuard,
    XeroLoggerService,
    IntegrationSyncLogService,
    IntegrationEntityMappingService,
    XeroIntegrationService,
    IntegrationOffboardingService,
  ],
})
export class IntegrationsModule { }
