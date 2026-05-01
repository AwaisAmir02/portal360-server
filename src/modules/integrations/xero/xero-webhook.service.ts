import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { XeroRepository } from './xero.repository';
import { XeroOAuthService } from './xero-oauth.service';
import { XeroLoggerService } from './xero-logger.service';
import { IntegrationTokenService } from '../integration-token.service';

export interface XeroWebhookEvent {
  resourceUrl: string;
  resourceId: string;
  eventDateUtc: string;
  eventType: 'CREATE' | 'UPDATE' | 'DELETE';
  eventCategory: string;
  tenantId: string;
  tenantType: string;
  eventId?: string;
}

@Injectable()
export class XeroWebhookService {
  private readonly logger = new Logger(XeroWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly xeroRepo: XeroRepository,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly tokens: IntegrationTokenService,
    private readonly xeroLogger: XeroLoggerService,
  ) {}

  async processEvents(events: XeroWebhookEvent[]): Promise<void> {
    this.logger.log({ msg: 'xero_webhook_processing', count: events.length });

    for (const event of events) {
      try {
        if (event.eventCategory !== 'CONTACT') continue;
        if (event.eventType !== 'CREATE' && event.eventType !== 'UPDATE') continue;
        await this.handleContactEvent(event);
      } catch (err) {
        this.logger.warn({
          msg: 'xero_webhook_event_failed',
          eventId: event.eventId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private async handleContactEvent(event: XeroWebhookEvent): Promise<void> {
    const { resourceId, tenantId } = event;

    // Find any client with an active company connection for this tenant
    const company = await this.prisma.xeroCompanyConnection.findFirst({
      where: { tenantId, isActive: true, isIgnored: false },
      select: { clientId: true, tenantName: true },
    });

    if (!company) {
      this.logger.debug({ msg: 'xero_webhook_no_connection', tenantId });
      return;
    }

    const conn = await this.xeroRepo.findConnection(company.clientId);
    if (!conn) return;

    const access = await this.tokens.ensureXeroAccessToken(conn);

    // Fetch full contact data via SDK (webhook payload only contains the resource ID)
    const xero = await this.xeroOAuth.buildClient(access);
    const resp = await xero.accountingApi.getContact(tenantId, resourceId) as any;
    const contact = resp?.body?.contacts?.[0] ?? resp?.body?.Contacts?.[0] ?? null;

    if (!contact) {
      this.logger.debug({ msg: 'xero_webhook_contact_not_found', resourceId });
      return;
    }

    await this.xeroRepo.upsertSyncedResourcePage(company.clientId, 'Contacts', [contact]);

    await this.xeroLogger.logEvent({
      clientId: company.clientId,
      tenantId,
      tenantName: company.tenantName ?? undefined,
      event: 'CONTACT_SYNCED',
      status: 'success',
      resource: 'Contacts',
      meta: {
        triggeredBy: 'webhook',
        contactId: resourceId,
        eventType: event.eventType,
      },
    });

    this.logger.debug({
      msg: 'xero_webhook_contact_synced',
      clientId: company.clientId,
      contactId: resourceId,
    });
  }
}
