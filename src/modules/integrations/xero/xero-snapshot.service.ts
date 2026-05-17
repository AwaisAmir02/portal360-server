import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class XeroSnapshotService {
  private readonly logger = new Logger(XeroSnapshotService.name);

  private static readonly LIST_FRESHNESS_MS = 60_000;
  private static readonly REPORT_FRESHNESS_MS = 5 * 60_000;

  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(private readonly prisma: PrismaService) {}

  async fetchList<T extends Record<string, any>>(args: {
    clientId: string;
    tenantId: string;
    resource: XeroListResource;
    force?: boolean;
    extract: (record: any) => XeroItemFields;
    fetcher: (ifModifiedSince: Date | undefined) => Promise<T[]>;
    cacheOnly?: boolean;
  }): Promise<{ items: any[]; fetchedFromXero: boolean; itemsAdded: number }> {
    const { clientId, tenantId, resource, force, extract, fetcher, cacheOnly } = args;
    const cacheKey = '';
    const lockKey = `list:${clientId}:${tenantId}:${resource}`;

    return this.runOnce(lockKey, async () => {
      if (cacheOnly) {
        // #region debug-point C:fetch-list-cache-only
        (() => {
          try {
            const fs = require('fs');
            const p = '.dbg/xero-invoice-not-syncing.env';
            let u = 'http://127.0.0.1:7777/event';
            let s = 'xero-invoice-not-syncing';
            try {
              const e = fs.readFileSync(p, 'utf8');
              u = e.match(/DEBUG_SERVER_URL=(.+)/)?.[1]?.trim() || u;
              s = e.match(/DEBUG_SESSION_ID=(.+)/)?.[1]?.trim() || s;
            } catch {}
            const payload = {
              sessionId: s,
              runId: 'pre-fix',
              hypothesisId: 'C',
              location: 'xero-snapshot.service.ts:fetchList(cacheOnly)',
              msg: '[DEBUG] xero_snapshot_fetch_list_cache_only',
              data: { clientId, tenantId, resource, force: Boolean(force) },
              ts: Date.now(),
              traceId: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            };
            (globalThis as any).fetch
              ?.(
                u,
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                },
              )
              .catch(() => {});
          } catch {}
        })();
        // #endregion
        const items = await this.readItems(clientId, tenantId, resource);
        return { items, fetchedFromXero: false, itemsAdded: 0 };
      }

      const cursor = await (this.prisma as any).xeroResourceCache.findUnique({
        where: {
          clientId_tenantId_resource_cacheKey: {
            clientId,
            tenantId,
            resource,
            cacheKey,
          },
        },
      });

      const fresh =
        !force &&
        cursor &&
        Date.now() - cursor.fetchedAt.getTime() < XeroSnapshotService.LIST_FRESHNESS_MS;

      // #region debug-point C:fetch-list-cursor
      (() => {
        try {
          const fs = require('fs');
          const p = '.dbg/xero-invoice-not-syncing.env';
          let u = 'http://127.0.0.1:7777/event';
          let s = 'xero-invoice-not-syncing';
          try {
            const e = fs.readFileSync(p, 'utf8');
            u = e.match(/DEBUG_SERVER_URL=(.+)/)?.[1]?.trim() || u;
            s = e.match(/DEBUG_SESSION_ID=(.+)/)?.[1]?.trim() || s;
          } catch {}
          const payload = {
            sessionId: s,
            runId: 'pre-fix',
            hypothesisId: 'C',
            location: 'xero-snapshot.service.ts:fetchList(cursor)',
            msg: '[DEBUG] xero_snapshot_fetch_list_cursor',
            data: {
              clientId,
              tenantId,
              resource,
              force: Boolean(force),
              fresh,
              cursorFetchedAt: cursor?.fetchedAt ? cursor.fetchedAt.toISOString?.() ?? String(cursor.fetchedAt) : null,
              cursorUpdatedDateUTC: cursor?.cursorUpdatedDateUTC ? cursor.cursorUpdatedDateUTC.toISOString?.() ?? String(cursor.cursorUpdatedDateUTC) : null,
            },
            ts: Date.now(),
            traceId: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          };
          (globalThis as any).fetch
            ?.(
              u,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              },
            )
            .catch(() => {});
        } catch {}
      })();
      // #endregion

      if (fresh) {
        const items = await this.readItems(clientId, tenantId, resource);
        return { items, fetchedFromXero: false, itemsAdded: 0 };
      }

      const ifModifiedSince = cursor?.cursorUpdatedDateUTC ?? undefined;
      let delta: T[] = [];
      try {
        delta = await fetcher(ifModifiedSince);
      } catch (err) {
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

      // #region debug-point D:fetch-list-result
      (() => {
        try {
          const fs = require('fs');
          const p = '.dbg/xero-invoice-not-syncing.env';
          let u = 'http://127.0.0.1:7777/event';
          let s = 'xero-invoice-not-syncing';
          try {
            const e = fs.readFileSync(p, 'utf8');
            u = e.match(/DEBUG_SERVER_URL=(.+)/)?.[1]?.trim() || u;
            s = e.match(/DEBUG_SESSION_ID=(.+)/)?.[1]?.trim() || s;
          } catch {}
          const payload = {
            sessionId: s,
            runId: 'pre-fix',
            hypothesisId: 'D',
            location: 'xero-snapshot.service.ts:fetchList(result)',
            msg: '[DEBUG] xero_snapshot_fetch_list_result',
            data: {
              clientId,
              tenantId,
              resource,
              ifModifiedSince: ifModifiedSince ? ifModifiedSince.toISOString?.() ?? String(ifModifiedSince) : null,
              deltaCount: Array.isArray(delta) ? delta.length : null,
              itemsAdded,
              newCursor: newCursor ? newCursor.toISOString?.() ?? String(newCursor) : null,
            },
            ts: Date.now(),
            traceId: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          };
          (globalThis as any).fetch
            ?.(
              u,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              },
            )
            .catch(() => {});
        } catch {}
      })();
      // #endregion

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
    return rows.map((r) => r.payload);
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
    cacheOnly?: boolean;
  }): Promise<{ payload: T | null; fetchedFromXero: boolean }> {
    const { clientId, tenantId, resource, cacheKey, force, fetcher, cacheOnly } = args;
    const lockKey = `report:${clientId}:${tenantId}:${resource}:${cacheKey}`;

    return this.runOnce(lockKey, async () => {
      const cached = await (this.prisma as any).xeroResourceCache.findUnique({
        where: {
          clientId_tenantId_resource_cacheKey: {
            clientId,
            tenantId,
            resource,
            cacheKey,
          },
        },
      });

      if (cacheOnly) {
        return { payload: (cached?.payload as T) ?? null, fetchedFromXero: false };
      }

      const fresh =
        !force &&
        cached &&
        Date.now() - cached.fetchedAt.getTime() < XeroSnapshotService.REPORT_FRESHNESS_MS;

      if (fresh && cached?.payload != null) {
        return { payload: cached.payload as T, fetchedFromXero: false };
      }

      let payload: T | null = null;
      try {
        payload = await fetcher();
      } catch (err) {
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
