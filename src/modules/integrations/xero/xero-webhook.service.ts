import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { RedisService } from '../../../redis/redis.service';
import { XeroRepository } from './xero.repository';
import { XeroOAuthService } from './xero-oauth.service';
import { XeroLoggerService } from './xero-logger.service';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { XeroSnapshotService } from './xero-snapshot.service';
import { shouldSyncContactRecord } from './xero-data-integrity.util';

// TTL for webhook event deduplication keys (24 hours).
// Xero may redeliver events for up to several hours after a timeout.
const WEBHOOK_DEDUP_TTL_SEC = 86_400;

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

// Categories that we process via webhook (real-time inbound sync)
const SUPPORTED_CATEGORIES = new Set([
  'CONTACT',
  'INVOICE',
  'PAYMENT',
  'CREDITNOTE',
  'CONTACTGROUP',
]);

@Injectable()
export class XeroWebhookService {
  private readonly logger = new Logger(XeroWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly xeroRepo: XeroRepository,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly tokens: IntegrationTokenService,
    private readonly xeroLogger: XeroLoggerService,
    private readonly syncLog: IntegrationSyncLogService,
    private readonly snapshot: XeroSnapshotService,
  ) {}

  async processEvents(events: XeroWebhookEvent[]): Promise<void> {
    this.logger.log({ msg: 'xero_webhook_processing', count: events.length });

    for (const event of events) {
      try {
        if (!SUPPORTED_CATEGORIES.has(event.eventCategory)) continue;

        // Deduplicate redelivered events using a short-lived Redis key per eventId.
        // setNxEx returns false when the key already exists, meaning we already
        // processed this delivery — skip it to prevent double-writes.
        if (event.eventId) {
          const dedupKey = `xero:webhook:dedup:${event.tenantId}:${event.eventId}`;
          const isNew = await this.redis.setNxEx(dedupKey, WEBHOOK_DEDUP_TTL_SEC, '1');
          if (!isNew) {
            this.logger.debug({
              msg: 'xero_webhook_duplicate_skipped',
              eventId: event.eventId,
              eventCategory: event.eventCategory,
            });
            continue;
          }
        }

        if (event.eventType === 'DELETE') {
          await this.handleDeleteEvent(event);
        } else {
          await this.handleUpsertEvent(event);
        }
      } catch (err) {
        this.logger.warn({
          msg: 'xero_webhook_event_failed',
          eventId: event.eventId,
          eventCategory: event.eventCategory,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // ─── Upsert (CREATE / UPDATE) ─────────────────────────────────────────────────

  private async handleUpsertEvent(event: XeroWebhookEvent): Promise<void> {
    const { resourceId, tenantId, eventCategory } = event;
    const start = Date.now();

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
    const xero = await this.xeroOAuth.buildClient(access);

    let resourceType: string;
    let fetched: unknown;

    switch (eventCategory) {
      case 'CONTACT': {
        const resp = await xero.accountingApi.getContact(tenantId, resourceId) as any;
        fetched = resp?.body?.contacts?.[0] ?? resp?.body?.Contacts?.[0] ?? null;
        resourceType = 'Contacts';
        break;
      }
      case 'INVOICE': {
        const resp = await xero.accountingApi.getInvoice(tenantId, resourceId) as any;
        fetched = resp?.body?.invoices?.[0] ?? resp?.body?.Invoices?.[0] ?? null;
        resourceType = 'Invoices';
        break;
      }
      case 'PAYMENT': {
        const resp = await xero.accountingApi.getPayment(tenantId, resourceId) as any;
        fetched = resp?.body?.payments?.[0] ?? resp?.body?.Payments?.[0] ?? null;
        resourceType = 'Payments';
        break;
      }
      case 'CREDITNOTE': {
        const resp = await xero.accountingApi.getCreditNote(tenantId, resourceId) as any;
        fetched = resp?.body?.creditNotes?.[0] ?? resp?.body?.CreditNotes?.[0] ?? null;
        resourceType = 'CreditNotes';
        break;
      }
      case 'CONTACTGROUP': {
        const resp = await xero.accountingApi.getContactGroup(tenantId, resourceId) as any;
        fetched = resp?.body?.contactGroups?.[0] ?? resp?.body?.ContactGroups?.[0] ?? null;
        resourceType = 'ContactGroups';
        break;
      }
      default:
        return;
    }

    if (!fetched) {
      this.logger.debug({ msg: 'xero_webhook_entity_not_found', resourceId, eventCategory });
      return;
    }

    const record = fetched as Record<string, unknown>;

    if (resourceType === 'Contacts' && !shouldSyncContactRecord(record)) {
      await this.prisma.syncedExternalRecord.deleteMany({
        where: {
          clientId: company.clientId,
          provider: 'XERO',
          resourceType: 'Contacts',
          externalId: resourceId,
        },
      });
      return;
    }

    await this.xeroRepo.upsertSyncedResourcePage(company.clientId, resourceType, [record]);

    if (resourceType === 'Contacts' || resourceType === 'Invoices') {
      try {
        await this.snapshot.upsertWebhookResource(
          company.clientId,
          tenantId,
          resourceType,
          record,
        );
      } catch (err) {
        this.logger.warn({
          msg: 'xero_webhook_snapshot_cache_failed',
          clientId: company.clientId,
          resourceType,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    await this.syncLog.log({
      clientId: company.clientId,
      provider: 'XERO',
      syncDirection: 'inbound',
      entityType: resourceType,
      entityId: resourceId,
      operation: event.eventType === 'CREATE' ? 'CREATE' : 'UPDATE',
      status: 'success',
      triggeredBy: 'webhook',
      responsePayload: { eventCategory, eventType: event.eventType },
      durationMs: Date.now() - start,
    });

    await this.xeroLogger.logEvent({
      clientId: company.clientId,
      tenantId,
      tenantName: company.tenantName ?? undefined,
      event: `${eventCategory}_SYNCED`,
      status: 'success',
      resource: resourceType,
      meta: {
        triggeredBy: 'webhook',
        resourceId,
        eventType: event.eventType,
      },
    });

    this.logger.debug({
      msg: 'xero_webhook_entity_synced',
      clientId: company.clientId,
      resourceType,
      resourceId,
    });
  }

  // ─── Delete ───────────────────────────────────────────────────────────────────

  private async handleDeleteEvent(event: XeroWebhookEvent): Promise<void> {
    const { resourceId, tenantId, eventCategory } = event;
    const start = Date.now();

    const company = await this.prisma.xeroCompanyConnection.findFirst({
      where: { tenantId, isActive: true, isIgnored: false },
      select: { clientId: true },
    });
    if (!company) return;

    const resourceTypeMap: Record<string, string> = {
      CONTACT: 'Contacts',
      INVOICE: 'Invoices',
      PAYMENT: 'Payments',
      CREDITNOTE: 'CreditNotes',
      CONTACTGROUP: 'ContactGroups',
    };

    const resourceType = resourceTypeMap[eventCategory];
    if (!resourceType) return;

    await this.prisma.syncedExternalRecord.deleteMany({
      where: {
        clientId: company.clientId,
        provider: 'XERO',
        resourceType,
        externalId: resourceId,
      },
    });

    await this.syncLog.log({
      clientId: company.clientId,
      provider: 'XERO',
      syncDirection: 'inbound',
      entityType: resourceType,
      entityId: resourceId,
      operation: 'DELETE',
      status: 'success',
      triggeredBy: 'webhook',
      durationMs: Date.now() - start,
    });

    this.logger.debug({
      msg: 'xero_webhook_entity_deleted',
      clientId: company.clientId,
      resourceType,
      resourceId,
    });
  }
}
