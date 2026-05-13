import { Injectable, Logger } from '@nestjs/common';
import { XMLParser } from 'fast-xml-parser';
import { Prisma } from '@prisma/client';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { IntegrationEntityMappingService } from '../integration-entity-mapping.service';
import { XpmRepository } from './xpm.repository';

const PM_BASE = 'https://api.xero.com/practicemanager/3.1';

export const XPM_RESOURCE = {
  Jobs: 'Jobs',
  Clients: 'Clients',
  Staff: 'Staff',
  Tasks: 'Tasks',
  Time: 'Time',
} as const;

export type XpmResourceType = (typeof XPM_RESOURCE)[keyof typeof XPM_RESOURCE];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function normalizePmRows(
  rows: Record<string, unknown>[],
): Array<{ externalId: string; payload: Prisma.InputJsonValue }> {
  const out: Array<{ externalId: string; payload: Prisma.InputJsonValue }> = [];
  for (const row of rows) {
    const id =
      pickStr(row, 'UUID') ||
      pickStr(row, 'Uuid') ||
      pickStr(row, 'uuid') ||
      pickStr(row, 'ID') ||
      pickStr(row, 'Id');
    if (!id) continue;
    out.push({
      externalId: id,
      payload: { ...row, _xpmId: id } as Prisma.InputJsonValue,
    });
  }
  return out;
}

function pickStr(row: Record<string, unknown>, key: string): string | undefined {
  const v = row[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function digList(
  parsed: unknown,
  paths: ReadonlyArray<readonly [string, string]>,
): Record<string, unknown>[] {
  const root = isRecord(parsed) ? parsed : {};
  const response = isRecord(root.Response) ? root.Response : root;
  if (!isRecord(response)) return [];
  for (const [container, item] of paths) {
    const c = response[container];
    if (c == null) continue;
    const bag = isRecord(c) ? c : {};
    const raw = bag[item];
    const rows = asArray(raw).filter(isRecord) as Record<string, unknown>[];
    if (rows.length) return rows;
  }
  return [];
}

@Injectable()
export class XpmSyncService {
  private readonly logger = new Logger(XpmSyncService.name);
  private readonly xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    isArray: (name) => ['Job', 'Client', 'Staff', 'Task', 'Time'].includes(name),
  });

  constructor(
    private readonly tokens: IntegrationTokenService,
    private readonly repo: XpmRepository,
    private readonly syncLog: IntegrationSyncLogService,
    private readonly entityMapping: IntegrationEntityMappingService,
  ) {}

  async syncAll(clientId: string): Promise<{
    ok: boolean;
    upsertsByType: Record<string, number>;
    error?: string;
  }> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) {
      return { ok: false, upsertsByType: {}, error: 'no_connection' };
    }

    let access: string;
    try {
      access = await this.tokens.ensureXpmAccessToken(conn);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn({ msg: 'xpm_token_error', clientId, error: msg });
      return { ok: false, upsertsByType: {}, error: msg };
    }

    const tenantId = conn.externalOrgId;
    const upsertsByType: Record<string, number> = {};
    let anyError = false;
    let lastErr: string | undefined;

    const specs: Array<{
      resourceType: string;
      url: string;
      fallbackUrl?: string;
      paths: ReadonlyArray<readonly [string, string]>;
    }> = [
      {
        resourceType: XPM_RESOURCE.Jobs,
        url: `${PM_BASE}/job.api/list`,
        fallbackUrl: `${PM_BASE}/job.api/current`,
        paths: [
          ['JobList', 'Job'],
          ['Jobs', 'Job'],
        ],
      },
      {
        resourceType: XPM_RESOURCE.Clients,
        url: `${PM_BASE}/client.api/list`,
        paths: [
          ['ClientList', 'Client'],
          ['Clients', 'Client'],
        ],
      },
      {
        resourceType: XPM_RESOURCE.Staff,
        url: `${PM_BASE}/staff.api/list`,
        paths: [
          ['StaffList', 'Staff'],
          ['Staffs', 'Staff'],
        ],
      },
      {
        resourceType: XPM_RESOURCE.Tasks,
        url: `${PM_BASE}/task.api/list`,
        paths: [
          ['TaskList', 'Task'],
          ['Tasks', 'Task'],
        ],
      },
    ];

    // entityType → portalEntityType for mapping
    const entityTypeMap: Record<string, string> = {
      [XPM_RESOURCE.Jobs]: 'Task',
      [XPM_RESOURCE.Clients]: 'Client',
      [XPM_RESOURCE.Staff]: 'Staff',
      [XPM_RESOURCE.Tasks]: 'TaskType',
    };

    for (const spec of specs) {
      const resourceStart = Date.now();
      try {
        let xml: string;
        try {
          xml = await this.fetchXml(access, tenantId, spec.url);
        } catch (e) {
          if (
            spec.fallbackUrl &&
            (e as { status?: number })?.status === 404
          ) {
            xml = await this.fetchXml(access, tenantId, spec.fallbackUrl);
          } else {
            throw e;
          }
        }
        const parsed = this.xmlParser.parse(xml);
        const rows = digList(parsed, spec.paths);
        const normalized = normalizePmRows(rows);
        const n = normalized.length
          ? await this.repo.upsertSyncedRows(clientId, spec.resourceType, normalized)
          : 0;
        upsertsByType[spec.resourceType] = n;

        // Build entity mappings for inbound records so outbound push can find them
        const portalType = entityTypeMap[spec.resourceType] ?? spec.resourceType;
        for (const row of normalized) {
          await this.entityMapping.upsertMapping({
            clientId, provider: 'XPM',
            portalEntityType: portalType,
            portalEntityId: row.externalId,   // xpm ID doubles as the reference key during inbound
            externalEntityType: spec.resourceType,
            externalId: row.externalId,
            syncDirection: 'inbound',
            syncStatus: 'synced',
          }).catch(() => {/* non-fatal */});
        }

        await this.syncLog.log({
          clientId, provider: 'XPM', syncDirection: 'inbound',
          entityType: spec.resourceType, operation: 'SYNC', status: 'success',
          triggeredBy: 'cron',
          responsePayload: { count: n },
          durationMs: Date.now() - resourceStart,
        });
      } catch (e) {
        anyError = true;
        const msg = e instanceof Error ? e.message : String(e);
        lastErr = msg.slice(0, 500);
        this.logger.warn({
          msg: 'xpm_resource_sync_failed',
          clientId,
          resourceType: spec.resourceType,
          error: msg,
        });
        await this.syncLog.log({
          clientId, provider: 'XPM', syncDirection: 'inbound',
          entityType: spec.resourceType, operation: 'SYNC', status: 'error',
          errorMessage: lastErr, triggeredBy: 'cron',
          durationMs: Date.now() - resourceStart,
        });
      }
    }

    // Time entries: rolling last 365 days (XPM API max range)
    const timeStart = Date.now();
    try {
      const to = new Date();
      const from = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
      const fmt = (d: Date) =>
        `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      const url = `${PM_BASE}/time.api/list?${new URLSearchParams({ from: fmt(from), to: fmt(to) })}`;
      const xml = await this.fetchXml(access, tenantId, url);
      const parsed = this.xmlParser.parse(xml);
      const rows = digList(parsed, [
        ['Times', 'Time'],
        ['TimeList', 'Time'],
      ]);
      const normalized = normalizePmRows(rows);
      const n = normalized.length
        ? await this.repo.upsertSyncedRows(clientId, XPM_RESOURCE.Time, normalized)
        : 0;
      upsertsByType[XPM_RESOURCE.Time] = n;

      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'inbound',
        entityType: XPM_RESOURCE.Time, operation: 'SYNC', status: 'success',
        triggeredBy: 'cron', responsePayload: { count: n },
        durationMs: Date.now() - timeStart,
      });
    } catch (e) {
      anyError = true;
      const msg = e instanceof Error ? e.message : String(e);
      lastErr = msg.slice(0, 500);
      this.logger.warn({ msg: 'xpm_time_sync_failed', clientId, error: msg });
      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'inbound',
        entityType: XPM_RESOURCE.Time, operation: 'SYNC', status: 'error',
        errorMessage: lastErr, triggeredBy: 'cron',
        durationMs: Date.now() - timeStart,
      });
    }

    await this.repo.setLastSync(clientId, anyError ? lastErr : null);

    return { ok: !anyError, upsertsByType, error: lastErr };
  }

  private async fetchXml(
    accessToken: string,
    tenantId: string,
    url: string,
  ): Promise<string> {
    let attempt = 0;
    let delayMs = 600;
    for (;;) {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/xml',
          'Xero-tenant-id': tenantId,
        },
      });
      const text = await res.text();
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= 4) {
          throw Object.assign(
            new Error(`XPM HTTP ${res.status}: ${text.slice(0, 200)}`),
            { status: res.status },
          );
        }
        attempt++;
        const retryAfter = Number(res.headers.get('retry-after') ?? 0);
        const wait = retryAfter > 0 ? retryAfter * 1000 : delayMs;
        await new Promise((r) =>
          setTimeout(r, Math.min(15_000, wait + Math.floor(Math.random() * 200))),
        );
        delayMs = Math.min(12_000, delayMs * 2);
        continue;
      }
      if (!res.ok) {
        throw Object.assign(
          new Error(`XPM HTTP ${res.status}: ${text.slice(0, 200)}`),
          { status: res.status },
        );
      }
      return text;
    }
  }
}
