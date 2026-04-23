import { Module } from '@nestjs/common';
import { IntegrationTokenRefreshJob } from './integration-token-refresh.job';
import { IntegrationOAuthStateService } from './integration-oauth-state.service';
import { IntegrationSyncOrchestratorService } from './integration-sync-orchestrator.service';
import { IntegrationTokenService } from './integration-token.service';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsRepository } from './integrations.repository';
import { IntegrationsService } from './integrations.service';
import { MyobIntegrationController } from './myob/myob.controller';
import { MyobIntegrationService } from './myob/myob-integration.service';
import { MyobOAuthService } from './myob/myob-oauth.service';
import { MyobRepository } from './myob/myob.repository';
import { MyobSyncService } from './myob/myob-sync.service';
import { QuickbooksIntegrationController } from './quickbooks/quickbooks.controller';
import { QuickbooksIntegrationService } from './quickbooks/quickbooks-integration.service';
import { QuickbooksOAuthService } from './quickbooks/quickbooks-oauth.service';
import { QuickbooksRepository } from './quickbooks/quickbooks.repository';
import { QuickbooksSyncService } from './quickbooks/quickbooks-sync.service';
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
import { LegacyV2EmailOAuthController } from './email/legacy-v2-email-oauth.controller';
import { OutlookIntegrationController } from './email/outlook.controller';
import { OutlookIntegrationService } from './email/outlook-integration.service';
import { OutlookOAuthService } from './email/outlook-oauth.service';
import { XeroIntegrationController } from './xero/xero.controller';
import { XeroOAuthRootController } from './xero/xero-oauth-root.controller';
import { XeroIntegrationService } from './xero/xero-integration.service';
import { XeroOAuthService } from './xero/xero-oauth.service';
import { XeroPracticeManagerSyncService } from './xero/xero-practice-manager-sync.service';
import { XeroRepository } from './xero/xero.repository';
import { XeroSyncService } from './xero/xero-sync.service';

@Module({
  controllers: [
    IntegrationsController,
    XeroOAuthRootController,
    XeroIntegrationController,
    MyobIntegrationController,
    QuickbooksIntegrationController,
    GmailIntegrationController,
    LegacyV2EmailOAuthController,
    OutlookIntegrationController,
    EmailSendController,
    EmailInboxController,
    VerifymyController,
  ],
  providers: [
    IntegrationsRepository,
    IntegrationsService,
    XeroIntegrationService,
    MyobIntegrationService,
    QuickbooksIntegrationService,
    IntegrationOAuthStateService,
    IntegrationTokenService,
    XeroOAuthService,
    MyobOAuthService,
    QuickbooksOAuthService,
    GmailOAuthService,
    OutlookOAuthService,
    GmailIntegrationService,
    OutlookIntegrationService,
    EmailSendService,
    EmailInboxService,
    QuickbooksRepository,
    QuickbooksSyncService,
    XeroRepository,
    MyobRepository,
    XeroPracticeManagerSyncService,
    XeroSyncService,
    MyobSyncService,
    IntegrationSyncOrchestratorService,
    VerifymyService,
    IntegrationTokenRefreshJob,
    ScheduledMessageDispatchJob,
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
  ],
})
export class IntegrationsModule {}
