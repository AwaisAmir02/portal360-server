import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class XeroSnapshotService {
  private readonly logger = new Logger(XeroSnapshotService.name);

  private static readonly LIST_FRESHNESS_MS = 60_000;
  private static readonly REPORT_FRESHNESS_MS = 5 * 60_000;

  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly serial = new Map<string, Promise<void>>();

  constructor(private readonly prisma: PrismaService) {}

  async fetchList<T extends Record<string, any>>(args: {
    clientId: string;
    tenantId: string;
    resource: XeroListResource;
    force?: boolean;
    extract: (record: any) => XeroItemFields;
    fetcher: (ifModifiedSince: Date | undefined) => Promise<T[]>;
  }): Promise<{
    items: any[];
    fetchedFromXero: boolean;
    itemsAdded: number;
  }> {
    const { clientId, tenantId, resource, force, extract, fetcher } = args;
    const cacheKey = '';
    const lockKey = `list:${clientId}:${tenantId}:${resource}`;

    return this.runOnce(lockKey, async () => {
      let cursor: any = null;
      try {
        cursor = await (this.prisma as any).xeroResourceCache.findUnique({
          where: {
            clientId_tenantId_resource_cacheKey: {
              clientId,
              tenantId,
              resource,
              cacheKey,
            },
          },
        });
      } catch (err) {
        // #region debug-point B:xero-snapshot-db-error
        await (typeof (globalThis as any).fetch === 'function'
          ? fetch('http://127.0.0.1:7777/event', {
              method: 'POST',
              body: JSON.stringify({
                sessionId: 'xero-dashboard-no-data',
                runId: 'pre',
                hypothesisId: 'B',
                location: 'xero-snapshot.service.ts:fetchList:findUnique',
                msg: '[DEBUG] xero_snapshot_db_error',
                data: { resource, error: err instanceof Error ? err.message : String(err) },
                ts: Date.now(),
              }),
            }).catch(() => {})
          : Promise.resolve());
        // #endregion
        throw err;
      }

      const fresh =
        !force &&
        cursor &&
        Date.now() - cursor.fetchedAt.getTime() < XeroSnapshotService.LIST_FRESHNESS_MS;

      if (fresh) {
        // #region debug-point C:xero-snapshot-list-cache-hit
        await (typeof (globalThis as any).fetch === 'function'
          ? fetch('http://127.0.0.1:7777/event', {
              method: 'POST',
              body: JSON.stringify({
                sessionId: 'xero-dashboard-no-data',
                runId: 'pre',
                hypothesisId: 'C',
                location: 'xero-snapshot.service.ts:fetchList',
                msg: '[DEBUG] xero_snapshot_list_cache_hit',
                data: { resource, tenantId },
                ts: Date.now(),
              }),
            }).catch(() => {})
          : Promise.resolve());
        // #endregion
        const items = await this.readItems(clientId, tenantId, resource);
        return { items, fetchedFromXero: false, itemsAdded: 0 };
      }

      const ifModifiedSince = cursor?.cursorUpdatedDateUTC ?? undefined;
      let delta: T[] = [];
      try {
        delta = await this.runSerial(`tenant:${clientId}:${tenantId}`, () =>
          fetcher(ifModifiedSince),
        );
      } catch (err) {
        // #region debug-point C:xero-snapshot-list-fetch-error
        await (typeof (globalThis as any).fetch === 'function'
          ? fetch('http://127.0.0.1:7777/event', {
              method: 'POST',
              body: JSON.stringify({
                sessionId: 'xero-dashboard-no-data',
                runId: 'pre',
                hypothesisId: 'C',
                location: 'xero-snapshot.service.ts:fetchList:fetcher',
                msg: '[DEBUG] xero_snapshot_list_fetch_error',
                data: {
                  resource,
                  tenantId,
                  ifModifiedSince: ifModifiedSince ? ifModifiedSince.toISOString() : null,
                  error: err instanceof Error ? err.message : String(err),
                },
                ts: Date.now(),
              }),
            }).catch(() => {})
          : Promise.resolve());
        // #endregion
        this.logger.warn({
          msg: 'xero_snapshot_fetch_failed',
          clientId,
          tenantId,
          resource,
          error: err instanceof Error ? err.message : String(err),
        });
        const items = await this.readItems(clientId, tenantId, resource);
        return { items, fetchedFromXero: false, itemsAdded: 0 };
      }

      const newCursor = this.computeWatermark(delta, cursor?.cursorUpdatedDateUTC ?? null);
      const itemsAdded = await this.applyDelta(clientId, tenantId, resource, delta, extract);

      await (this.prisma as any).xeroResourceCache.upsert({
        where: {
          clientId_tenantId_resource_cacheKey: {
            clientId,
            tenantId,
            resource,
            cacheKey,
          },
        },
        create: {
          clientId,
          tenantId,
          resource,
          cacheKey,
          cursorUpdatedDateUTC: newCursor,
          fetchedAt: new Date(),
          itemCount: itemsAdded,
        },
        update: {
          cursorUpdatedDateUTC: newCursor ?? cursor?.cursorUpdatedDateUTC ?? null,
          fetchedAt: new Date(),
          itemCount: { increment: itemsAdded },
        },
      });

      const items = await this.readItems(clientId, tenantId, resource);
      // #region debug-point C:xero-snapshot-list-cache-refresh
      await (typeof (globalThis as any).fetch === 'function'
        ? fetch('http://127.0.0.1:7777/event', {
            method: 'POST',
            body: JSON.stringify({
              sessionId: 'xero-dashboard-no-data',
              runId: 'pre',
              hypothesisId: 'C',
              location: 'xero-snapshot.service.ts:fetchList',
              msg: '[DEBUG] xero_snapshot_list_cache_refresh',
              data: { resource, tenantId, deltaCount: Array.isArray(delta) ? delta.length : null, itemsAdded },
              ts: Date.now(),
            }),
          }).catch(() => {})
        : Promise.resolve());
      // #endregion
      return { items, fetchedFromXero: true, itemsAdded };
    });
  }

  async readItems(
    clientId: string,
    tenantId: string,
    resource: XeroListResource,
    where: any = {},
  ): Promise<any[]> {
    const rows = await (this.prisma as any).xeroResourceItem.findMany({
      where: { clientId, tenantId, resource, ...where },
      orderBy: { recordDate: 'desc' },
    });
    return rows.map((r: any) => r.payload);
  }

  async pageItems(args: {
    clientId: string;
    tenantId: string;
    resource: XeroListResource;
    where?: any;
    orderBy?: any;
    skip?: number;
    take?: number;
  }) {
    const { clientId, tenantId, resource, where = {}, orderBy, skip, take } = args;
    return (this.prisma as any).xeroResourceItem.findMany({
      where: { clientId, tenantId, resource, ...where },
      orderBy: orderBy ?? { recordDate: 'desc' },
      skip,
      take,
    });
  }

  async fetchReport<T>(args: {
    clientId: string;
    tenantId: string;
    resource: XeroReportResource;
    cacheKey: string;
    force?: boolean;
    fetcher: () => Promise<T>;
  }): Promise<{ payload: T | null; fetchedFromXero: boolean }> {
    const { clientId, tenantId, resource, cacheKey, force, fetcher } = args;
    const lockKey = `report:${clientId}:${tenantId}:${resource}:${cacheKey}`;

    return this.runOnce(lockKey, async () => {
      let cached: any = null;
      try {
        cached = await (this.prisma as any).xeroResourceCache.findUnique({
          where: {
            clientId_tenantId_resource_cacheKey: {
              clientId,
              tenantId,
              resource,
              cacheKey,
            },
          },
        });
      } catch (err) {
        // #region debug-point B:xero-snapshot-report-db-error
        await (typeof (globalThis as any).fetch === 'function'
          ? fetch('http://127.0.0.1:7777/event', {
              method: 'POST',
              body: JSON.stringify({
                sessionId: 'xero-dashboard-no-data',
                runId: 'pre',
                hypothesisId: 'B',
                location: 'xero-snapshot.service.ts:fetchReport:findUnique',
                msg: '[DEBUG] xero_snapshot_report_db_error',
                data: { resource, cacheKey, error: err instanceof Error ? err.message : String(err) },
                ts: Date.now(),
              }),
            }).catch(() => {})
          : Promise.resolve());
        // #endregion
        throw err;
      }

      const fresh =
        !force &&
        cached &&
        Date.now() - cached.fetchedAt.getTime() < XeroSnapshotService.REPORT_FRESHNESS_MS;

      if (fresh && cached?.payload != null) {
        // #region debug-point C:xero-snapshot-report-cache-hit
        await (typeof (globalThis as any).fetch === 'function'
          ? fetch('http://127.0.0.1:7777/event', {
              method: 'POST',
              body: JSON.stringify({
                sessionId: 'xero-dashboard-no-data',
                runId: 'pre',
                hypothesisId: 'C',
                location: 'xero-snapshot.service.ts:fetchReport',
                msg: '[DEBUG] xero_snapshot_report_cache_hit',
                data: { resource, tenantId, cacheKey },
                ts: Date.now(),
              }),
            }).catch(() => {})
          : Promise.resolve());
        // #endregion
        return { payload: cached.payload as T, fetchedFromXero: false };
      }

      let payload: T | null = null;
      try {
        payload = await this.runSerial(`tenant:${clientId}:${tenantId}`, () => fetcher());
      } catch (err) {
        // #region debug-point C:xero-snapshot-report-fetch-error
        await (typeof (globalThis as any).fetch === 'function'
          ? fetch('http://127.0.0.1:7777/event', {
              method: 'POST',
              body: JSON.stringify({
                sessionId: 'xero-dashboard-no-data',
                runId: 'pre',
                hypothesisId: 'C',
                location: 'xero-snapshot.service.ts:fetchReport:fetcher',
                msg: '[DEBUG] xero_snapshot_report_fetch_error',
                data: { resource, tenantId, cacheKey, error: err instanceof Error ? err.message : String(err) },
                ts: Date.now(),
              }),
            }).catch(() => {})
          : Promise.resolve());
        // #endregion
        this.logger.warn({
          msg: 'xero_snapshot_report_failed',
          clientId,
          tenantId,
          resource,
          cacheKey,
          error: err instanceof Error ? err.message : String(err),
        });
        return { payload: (cached?.payload as T) ?? null, fetchedFromXero: false };
      }

      await (this.prisma as any).xeroResourceCache.upsert({
        where: {
          clientId_tenantId_resource_cacheKey: {
            clientId,
            tenantId,
            resource,
            cacheKey,
          },
        },
        create: {
          clientId,
          tenantId,
          resource,
          cacheKey,
          payload: payload as Prisma.InputJsonValue,
          fetchedAt: new Date(),
        },
        update: {
          payload: payload as Prisma.InputJsonValue,
          fetchedAt: new Date(),
        },
      });

      // #region debug-point C:xero-snapshot-report-cache-refresh
      await (typeof (globalThis as any).fetch === 'function'
        ? fetch('http://127.0.0.1:7777/event', {
            method: 'POST',
            body: JSON.stringify({
              sessionId: 'xero-dashboard-no-data',
              runId: 'pre',
              hypothesisId: 'C',
              location: 'xero-snapshot.service.ts:fetchReport',
              msg: '[DEBUG] xero_snapshot_report_cache_refresh',
              data: { resource, tenantId, cacheKey, fetchedFromXero: true },
              ts: Date.now(),
            }),
          }).catch(() => {})
        : Promise.resolve());
      // #endregion
      return { payload, fetchedFromXero: true };
    });
  }

  private runOnce<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(lockKey) as Promise<T> | undefined;
    if (existing) return existing;
    const promise = (async () => {
      try {
        return await fn();
      } finally {
        this.inflight.delete(lockKey);
      }
    })();
    this.inflight.set(lockKey, promise);
    return promise;
  }

  private runSerial<T>(groupKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.serial.get(groupKey) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.serial.set(
      groupKey,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  private computeWatermark(items: any[], prev: Date | null): Date | null {
    let max: number = prev ? prev.getTime() : 0;
    for (const it of items) {
      const raw = it?.UpdatedDateUTC ?? it?.updatedDateUTC ?? null;
      const ms = this.toMillis(raw);
      if (ms != null && ms > max) max = ms;
    }
    return max > 0 ? new Date(max) : prev;
  }

  private async applyDelta(
    clientId: string,
    tenantId: string,
    resource: XeroListResource,
    items: any[],
    extract: (record: any) => XeroItemFields,
  ): Promise<number> {
    if (!items.length) return 0;
    const BATCH = 25;
    let written = 0;
    for (let i = 0; i < items.length; i += BATCH) {
      const slice = items.slice(i, i + BATCH);
      await Promise.all(
        slice.map(async (raw) => {
          const fields = extract(raw);
          if (!fields.externalId) return;
          await (this.prisma as any).xeroResourceItem.upsert({
            where: {
              clientId_tenantId_resource_externalId: {
                clientId,
                tenantId,
                resource,
                externalId: fields.externalId,
              },
            },
            create: {
              clientId,
              tenantId,
              resource,
              externalId: fields.externalId,
              payload: raw,
              updatedDateUTC: fields.updatedDateUTC,
              recordDate: fields.recordDate,
              status: fields.status,
            },
            update: {
              payload: raw,
              updatedDateUTC: fields.updatedDateUTC,
              recordDate: fields.recordDate,
              status: fields.status,
            },
          });
          written += 1;
        }),
      );
    }
    return written;
  }

  private toMillis(v: unknown): number | null {
    if (v == null || v === '') return null;
    if (v instanceof Date) {
      const t = v.getTime();
      return Number.isFinite(t) ? t : null;
    }
    if (typeof v === 'string') {
      const m = v.match(/\/Date\((\d+)/);
      if (m) {
        const n = Number(m[1]);
        return Number.isFinite(n) ? n : null;
      }
      const parsed = new Date(v).getTime();
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }
}

export type XeroListResource =
  | 'Invoices'
  | 'BankTransactions'
  | 'Contacts'
  | 'Quotes'
  | 'Payments'
  | 'Accounts'
  | 'Employees'
  | 'RepeatingInvoices';

export type XeroReportResource = 'Reports/BalanceSheet' | 'Reports/ProfitAndLoss';

export interface XeroItemFields {
  externalId: string;
  updatedDateUTC: Date | null;
  recordDate: Date | null;
  status: string | null;
}
