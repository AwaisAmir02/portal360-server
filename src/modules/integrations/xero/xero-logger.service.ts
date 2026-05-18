import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

export type XeroEventType =
  | 'CONNECT'
  | 'DISCONNECT'
  | 'REAUTH_REQUIRED'
  | 'AUTH_ERROR'
  | 'TOKEN_REFRESH'
  | 'TOKEN_REFRESH_FAILED'
  | 'TOKEN_EXPIRED'
  | 'SYNC_START'
  | 'SYNC_SUCCESS'
  | 'SYNC_FAILED'
  | 'SYNC_PARTIAL'
  | 'RESOURCE_SYNC_SUCCESS'
  | 'RESOURCE_SYNC_FAILED'
  | 'RESOURCE_SYNC_SKIPPED'
  | 'WEBHOOK_RECEIVED'
  | 'WEBHOOK_PROCESSED'
  | 'WEBHOOK_FAILED'
  | 'WEBHOOK_SIGNATURE_FAIL'
  | 'TENANT_DISCONNECT'
  | 'ORG_MAPPED'
  | 'ORG_UNMAPPED'
  | 'ORG_CREATED'
  | 'CONTACT_SYNCED'
  | 'INVOICE_SYNCED'
  | 'PAYMENT_SYNCED'
  | 'CREDITNOTE_SYNCED'
  | 'CONTACTGROUP_SYNCED'
  | 'RATE_LIMIT'
  | 'PERMISSION_ERROR'
  | 'ERROR';

export type XeroErrorSource =
  | 'XERO_API'
  | 'XERO_AUTH'
  | 'XERO_RATE_LIMIT'
  | 'OUR_SERVER'
  | 'TOKEN'
  | 'NETWORK'
  | 'WEBHOOK'
  | 'USER_ACTION';

export interface XeroLogDto {
  clientId?: string;
  userId?: string;
  connectionId?: string;
  xeroEmail?: string;
  tenantId?: string;
  tenantName?: string;
  event: XeroEventType;
  status?: 'success' | 'failed' | 'warning' | 'info' | 'skipped';
  resource?: string;
  error?: Error | unknown;
  syncStats?: {
    totalResources?: number;
    resourcesSynced?: number;
    resourcesFailed?: number;
    resourcesSkipped?: number;
    recordCount?: number;
    durationMs?: number;
    totalTenants?: number;
    tenantsProcessed?: number;
    tenantsFailed?: number;
  };
  meta?: Record<string, unknown>;
}

@Injectable()
export class XeroLoggerService {
  private readonly logger = new Logger(XeroLoggerService.name);

  constructor(private readonly prisma: PrismaService) {}

  classifyError(err: unknown): XeroErrorSource {
    if (!err) return 'OUR_SERVER';
    const e = err as any;
    const status = e?.response?.status ?? e?.status ?? e?.httpStatus ?? 0;
    const message = (
      e?.response?.data?.Detail ??
      e?.response?.data?.message ??
      e?.message ??
      ''
    ).toLowerCase();
    const code = (
      e?.response?.data?.Type ??
      e?.response?.data?.error ??
      e?.code ??
      ''
    ).toLowerCase();

    if (
      status === 429 ||
      message.includes('rate limit') ||
      message.includes('too many requests')
    ) {
      return 'XERO_RATE_LIMIT';
    }
    if (
      [401, 403].includes(status) ||
      ['unauthorized', 'forbidden', 'invalid_grant', 'invalid_client', 'insufficient scope'].some(
        (k) => message.includes(k) || code.includes(k),
      )
    ) {
      if (['invalid_grant', 'token', 'expired'].some((k) => message.includes(k) || code.includes(k))) {
        return 'TOKEN';
      }
      return 'XERO_AUTH';
    }
    if (status >= 500 && status < 600) return 'XERO_API';
    if (
      ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND'].includes(e?.code ?? '') ||
      message.includes('timeout') ||
      message.includes('network')
    ) {
      return 'NETWORK';
    }
    if (message.includes('webhook') || message.includes('signature')) return 'WEBHOOK';
    if (['token', 'credential', 'refresh_token', 'access_token'].some((k) => message.includes(k) || code.includes(k))) {
      return 'TOKEN';
    }
    if (status >= 400 && status < 500) return 'OUR_SERVER';
    return 'OUR_SERVER';
  }

  extractErrorDetails(err: unknown): Record<string, unknown> | null {
    if (!err) return null;
    const e = err as any;
    const apiError = e?.response?.data;
    return {
      message: e?.message ?? 'Unknown error',
      code: apiError?.Type ?? apiError?.error ?? e?.code ?? '',
      httpStatus: e?.response?.status ?? null,
      xeroError: apiError?.Detail ?? apiError?.error_description ?? apiError?.Message ?? '',
      stack: process.env.NODE_ENV !== 'production' ? e?.stack : undefined,
      rawResponse: apiError ?? null,
    };
  }

  async logEvent(dto: XeroLogDto): Promise<void> {
    try {
      const errorSource = dto.error ? this.classifyError(dto.error) : null;
      const errorDetails = dto.error ? this.extractErrorDetails(dto.error) : null;

      await this.prisma.xeroLog.create({
        data: {
          clientId: dto.clientId ?? null,
          userId: dto.userId ?? null,
          connectionId: dto.connectionId ?? null,
          xeroEmail: dto.xeroEmail ?? null,
          tenantId: dto.tenantId ?? null,
          tenantName: dto.tenantName ?? null,
          event: dto.event,
          status: dto.status ?? 'info',
          resource: dto.resource ?? null,
          errorSource,
          errorDetails: errorDetails as any,
          syncStats: dto.syncStats as any,
          meta: {
            triggeredBy: 'system',
            ...(dto.meta ?? {}),
          },
        },
      });
    } catch (logErr) {
      this.logger.warn({
        msg: 'xero_log_write_failed',
        error: logErr instanceof Error ? logErr.message : String(logErr),
      });
    }
  }

  async withSyncLogging<T>(
    context: Omit<XeroLogDto, 'event' | 'status'>,
    fn: () => Promise<T>,
  ): Promise<T> {
    const startTime = Date.now();
    await this.logEvent({ ...context, event: 'SYNC_START', status: 'info' });
    try {
      const result = await fn();
      const durationMs = Date.now() - startTime;
      const r = result as any;
      const failed = r?.resourcesFailed ?? r?.failed ?? 0;
      const synced = r?.resourcesSynced ?? r?.synced ?? 0;
      const skipped = r?.resourcesSkipped ?? r?.skipped ?? 0;
      const total = r?.totalResources ?? synced + failed + skipped;
      const hasPartial = failed > 0 && synced > 0;
      const allFailed = failed > 0 && synced === 0;
      await this.logEvent({
        ...context,
        event: allFailed ? 'SYNC_FAILED' : hasPartial ? 'SYNC_PARTIAL' : 'SYNC_SUCCESS',
        status: allFailed ? 'failed' : hasPartial ? 'warning' : 'success',
        syncStats: { totalResources: total, resourcesSynced: synced, resourcesFailed: failed, resourcesSkipped: skipped, durationMs },
      });
      return result;
    } catch (err) {
      const durationMs = Date.now() - startTime;
      await this.logEvent({ ...context, event: 'SYNC_FAILED', status: 'failed', error: err, syncStats: { durationMs } });
      throw err;
    }
  }

  async withResourceLogging<T>(
    context: Omit<XeroLogDto, 'event' | 'status'> & { resource: string },
    fn: () => Promise<T>,
  ): Promise<T> {
    const startTime = Date.now();
    try {
      const result = await fn();
      const durationMs = Date.now() - startTime;
      const r = result as any;
      if (r?.skip) {
        await this.logEvent({
          ...context,
          event: 'RESOURCE_SYNC_SKIPPED',
          status: 'skipped',
          syncStats: { recordCount: 0, durationMs },
          meta: { ...(context.meta ?? {}), note: r.reason ?? 'Skipped', httpStatus: r.httpStatus },
        });
        return result;
      }
      const recordCount = Array.isArray(result) ? result.length : (r?.recordCount ?? r?.count ?? 0);
      await this.logEvent({
        ...context,
        event: 'RESOURCE_SYNC_SUCCESS',
        status: 'success',
        syncStats: { recordCount, durationMs },
      });
      return result;
    } catch (err) {
      const durationMs = Date.now() - startTime;
      await this.logEvent({ ...context, event: 'RESOURCE_SYNC_FAILED', status: 'failed', error: err, syncStats: { recordCount: 0, durationMs } });
      throw err;
    }
  }
}
