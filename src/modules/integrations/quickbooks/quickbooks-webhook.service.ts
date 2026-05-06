import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { QuickbooksRepository } from './quickbooks.repository';
import { QuickbooksSyncService } from './quickbooks-sync.service';
import { QB_ALL_RESOURCES } from './quickbooks-sync.service';

export interface QbWebhookEntity {
  name: string;
  id: string;
  operation: 'Create' | 'Update' | 'Delete' | 'Void' | 'Merge';
  lastUpdated?: string;
}

export interface QbWebhookDataChangeEvent {
  entities: QbWebhookEntity[];
}

export interface QbWebhookNotification {
  realmId: string;
  dataChangeEvent: QbWebhookDataChangeEvent;
}

// Strict whitelist of QB entity types that may arrive via webhook.
// Prevents query injection if a forged or unexpected payload bypasses
// signature verification (e.g. when QUICKBOOKS_WEBHOOK_VERIFIER is not set).
const ALLOWED_QB_ENTITY_TYPES = new Set<string>(QB_ALL_RESOURCES);

// QB entity IDs are always positive integers — enforce it strictly.
const QB_ID_RE = /^\d+$/;

@Injectable()
export class QuickbooksWebhookService {
  private readonly logger = new Logger(QuickbooksWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly qbRepo: QuickbooksRepository,
    private readonly qbSync: QuickbooksSyncService,
  ) {}

  async processNotifications(notifications: QbWebhookNotification[]): Promise<void> {
    this.logger.log({ msg: 'qb_webhook_processing', count: notifications.length });

    for (const notification of notifications) {
      const { realmId, dataChangeEvent } = notification;
      const entities = dataChangeEvent?.entities ?? [];

      if (entities.length === 0) continue;

      const connection = await this.qbRepo.findConnectionByRealmId(realmId);
      if (!connection) {
        this.logger.debug({ msg: 'qb_webhook_no_connection', realmId });
        continue;
      }
      const { clientId } = connection;

      for (const entity of entities) {
        const { name: resourceType, id: resourceId, operation } = entity;

        // ── Input validation ──────────────────────────────────────────────────
        // Reject unknown entity types — guards against query injection in the
        // QB SQL-like Query API even when HMAC verification is disabled in dev.
        if (!ALLOWED_QB_ENTITY_TYPES.has(resourceType)) {
          this.logger.warn({
            msg: 'qb_webhook_unknown_entity_type',
            clientId,
            realmId,
            resourceType,
          });
          continue;
        }

        // All QuickBooks entity IDs are positive integers
        if (!QB_ID_RE.test(resourceId)) {
          this.logger.warn({
            msg: 'qb_webhook_invalid_entity_id',
            clientId,
            realmId,
            resourceType,
            resourceId,
          });
          continue;
        }

        try {
          if (
            operation === 'Create' ||
            operation === 'Update' ||
            operation === 'Merge'
          ) {
            // Both resourceType and resourceId are validated above — safe to interpolate
            const query = `select * from ${resourceType} where Id = '${resourceId}'`;
            await this.qbSync.syncSingleResource(clientId, resourceType, query);
            this.logger.debug({
              msg: 'qb_webhook_synced',
              clientId,
              realmId,
              resourceType,
              resourceId,
              operation,
            });
          } else if (operation === 'Delete' || operation === 'Void') {
            await this.prisma.syncedExternalRecord.deleteMany({
              where: {
                clientId,
                provider: 'QUICKBOOKS',
                resourceType,
                externalId: resourceId,
              },
            });
            this.logger.debug({
              msg: 'qb_webhook_deleted',
              clientId,
              realmId,
              resourceType,
              resourceId,
            });
          }
        } catch (err) {
          this.logger.warn({
            msg: 'qb_webhook_entity_failed',
            clientId,
            realmId,
            resourceType,
            resourceId,
            operation,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }
}
