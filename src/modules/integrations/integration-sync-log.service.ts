import { Injectable, Logger } from '@nestjs/common';
import { IntegrationProvider, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface SyncLogEntry {
  clientId: string;
  provider: IntegrationProvider;
  syncDirection: 'inbound' | 'outbound';
  entityType: string;
  entityId?: string;
  operation: 'CREATE' | 'UPDATE' | 'DELETE' | 'SYNC' | 'WEBHOOK';
  status: 'success' | 'error' | 'skipped' | 'conflict';
  requestPayload?: unknown;
  responsePayload?: unknown;
  errorMessage?: string;
  retryCount?: number;
  triggeredBy?: 'webhook' | 'cron' | 'manual' | 'queue';
  durationMs?: number;
}

@Injectable()
export class IntegrationSyncLogService {
  private readonly logger = new Logger(IntegrationSyncLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  async log(entry: SyncLogEntry): Promise<void> {
    try {
      await this.prisma.integrationSyncLog.create({
        data: {
          clientId: entry.clientId,
          provider: entry.provider,
          syncDirection: entry.syncDirection,
          entityType: entry.entityType,
          entityId: entry.entityId ?? null,
          operation: entry.operation,
          status: entry.status,
          requestPayload: entry.requestPayload
            ? (entry.requestPayload as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          responsePayload: entry.responsePayload
            ? (entry.responsePayload as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          errorMessage: entry.errorMessage
            ? entry.errorMessage.slice(0, 2000)
            : null,
          retryCount: entry.retryCount ?? 0,
          triggeredBy: entry.triggeredBy ?? null,
          durationMs: entry.durationMs ?? null,
        },
      });
    } catch (err) {
      this.logger.warn({
        msg: 'sync_log_write_failed',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Bulk log multiple entries (fire-and-forget style). */
  async logMany(entries: SyncLogEntry[]): Promise<void> {
    await Promise.all(entries.map((e) => this.log(e)));
  }

  /** Query logs for a client+provider with optional filters. */
  async findLogs(params: {
    clientId: string;
    provider?: IntegrationProvider;
    entityType?: string;
    status?: string;
    syncDirection?: string;
    fromDate?: Date;
    toDate?: Date;
    take?: number;
    skip?: number;
  }) {
    const { clientId, provider, entityType, status, syncDirection, fromDate, toDate, take = 50, skip = 0 } = params;

    const where: Prisma.IntegrationSyncLogWhereInput = {
      clientId,
      ...(provider && { provider }),
      ...(entityType && { entityType }),
      ...(status && { status }),
      ...(syncDirection && { syncDirection }),
      ...(fromDate || toDate
        ? {
            createdAt: {
              ...(fromDate && { gte: fromDate }),
              ...(toDate && { lte: toDate }),
            },
          }
        : {}),
    };

    const [records, total] = await Promise.all([
      this.prisma.integrationSyncLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: Math.min(200, take),
        skip,
        select: {
          id: true,
          provider: true,
          syncDirection: true,
          entityType: true,
          entityId: true,
          operation: true,
          status: true,
          errorMessage: true,
          retryCount: true,
          triggeredBy: true,
          durationMs: true,
          createdAt: true,
        },
      }),
      this.prisma.integrationSyncLog.count({ where }),
    ]);

    return { records, total, take, skip };
  }

  /** Delete logs older than a given date to prevent unbounded growth. */
  async pruneOldLogs(olderThan: Date): Promise<number> {
    const result = await this.prisma.integrationSyncLog.deleteMany({
      where: { createdAt: { lt: olderThan } },
    });
    return result.count;
  }
}
