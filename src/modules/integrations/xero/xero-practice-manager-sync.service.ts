import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { XMLParser } from 'fast-xml-parser';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationsRepository } from '../integrations.repository';
import { XeroRepository } from './xero.repository';

const PM_BASE = 'https://api.xero.com/practicemanager/3.1';

/** Stored as SyncedExternalRecord.resourceType */
export const PM_RESOURCE = {
  Jobs: 'PM_Jobs',
  Clients: 'PM_Clients',
  Staff: 'PM_Staff',
  Tasks: 'PM_Tasks',
  Time: 'PM_Time',
} as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

/**
 * XPM 3.1 returns PascalCase fields from XML; normalize to plain records with a stable id.
 */
function normalizePmRows(
  entities: Record<string, unknown>[],
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const row of entities) {
    const id =
      pickStr(row, 'UUID') ||
      pickStr(row, 'Uuid') ||
      pickStr(row, 'uuid');
    if (!id) continue;
    out.push({ ...row, _pmId: id });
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
    if (c === undefined || c === null) continue;
    const bag = isRecord(c) ? c : {};
    const raw = bag[item];
    const rows = asArray(raw).filter(isRecord) as Record<string, unknown>[];
    if (rows.length) return rows;
  }
  return [];
}

@Injectable()
export class XeroPracticeManagerSyncService {
  private readonly logger = new Logger(XeroPracticeManagerSyncService.name);
  private readonly parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    isArray: (name) =>
      ['Job', 'Client', 'Staff', 'Task', 'Time'].includes(name),
  });

  constructor(
    private readonly config: ConfigService,
    private readonly tokens: IntegrationTokenService,
    private readonly xeroRepo: XeroRepository,
    private readonly integrations: IntegrationsRepository,
  ) {}

  private pmSyncEnabled(): boolean {
    const v = this.config.get<string>('XERO_PM_SYNC_ENABLED')?.trim();
    if (v === undefined || v === '') return true;
    return v.toLowerCase() !== 'false';
  }

  private sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Pulls jobs, clients, staff, tasks, and a rolling time window into `SyncedExternalRecord`.
   * Non-fatal on 403 (missing PM scopes) or other errors — accounting sync still succeeds.
   */
  async syncPracticeManager(clientId: string): Promise<{
    ok: boolean;
    upsertsByType: Record<string, number>;
    error?: string;
    httpStatus?: number;
  }> {
    if (!this.pmSyncEnabled()) {
      await this.patchPmMetadata(clientId, {
        ok: false,
        skipped: true,
        upsertsByType: {},
        error: 'pm_sync_disabled',
        at: new Date().toISOString(),
      });
      return { ok: false, upsertsByType: {}, error: 'pm_sync_disabled' };
    }

    const conn = await this.xeroRepo.findConnection(clientId);
    if (!conn?.externalOrgId) {
      return { ok: false, upsertsByType: {}, error: 'no_tenant' };
    }
    const tenantId = conn.externalOrgId;

    let access: string;
    try {
      access = await this.tokens.ensureXeroAccessToken(conn);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.patchPmMetadata(clientId, {
        ok: false,
        upsertsByType: {},
        error: msg.slice(0, 500),
      });
      return { ok: false, upsertsByType: {}, error: msg };
    }

    const upsertsByType: Record<string, number> = {};
    let lastErr: string | undefined;
    let lastStatus: number | undefined;
    let anyForbidden = false;
    let okEndpoints = 0;

    const jobs = [
      {
        resourceType: PM_RESOURCE.Jobs,
        url: `${PM_BASE}/job.api/list`,
        paths: [
          ['JobList', 'Job'],
          ['Jobs', 'Job'],
        ] as Array<[string, string]>,
      },
      {
        resourceType: PM_RESOURCE.Clients,
        url: `${PM_BASE}/client.api/list`,
        paths: [
          ['ClientList', 'Client'],
          ['Clients', 'Client'],
        ],
      },
      {
        resourceType: PM_RESOURCE.Staff,
        url: `${PM_BASE}/staff.api/list`,
        paths: [
          ['StaffList', 'Staff'],
          ['Staffs', 'Staff'],
        ],
      },
      {
        resourceType: PM_RESOURCE.Tasks,
        url: `${PM_BASE}/task.api/list`,
        paths: [
          ['TaskList', 'Task'],
          ['Tasks', 'Task'],
        ],
      },
    ] as const;

    for (const spec of jobs) {
      try {
        let xml: string;
        if (spec.resourceType === PM_RESOURCE.Jobs) {
          try {
            xml = await this.fetchPmXml(access, tenantId, spec.url);
          } catch (e) {
            const st = (e as { status?: number })?.status;
            if (st === 404) {
              xml = await this.fetchPmXml(
                access,
                tenantId,
                `${PM_BASE}/job.api/current`,
              );
            } else {
              throw e;
            }
          }
        } else {
          xml = await this.fetchPmXml(access, tenantId, spec.url);
        }
        const parsed = this.parser.parse(xml);
        const rows = digList(parsed, spec.paths);
        const norm = normalizePmRows(rows);
        const n = norm.length
          ? await this.xeroRepo.upsertSyncedResourcePage(
              clientId,
              spec.resourceType,
              norm,
            )
          : 0;
        upsertsByType[spec.resourceType] = n;
        okEndpoints += 1;
      } catch (e) {
        const status = (e as { status?: number })?.status;
        if (status === 403) anyForbidden = true;
        const msg = e instanceof Error ? e.message : String(e);
        lastErr = msg.slice(0, 500);
        lastStatus = status;
        this.logger.warn({
          msg: 'xpm_resource_sync_failed',
          clientId,
          resourceType: spec.resourceType,
          status,
          message: msg,
        });
      }
    }

    // Time: last 365 days (API max range is one year).
    try {
      const to = new Date();
      const from = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
      const fmt = (d: Date) =>
        `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      const sp = new URLSearchParams({ from: fmt(from), to: fmt(to) });
      const url = `${PM_BASE}/time.api/list?${sp.toString()}`;
      const xml = await this.fetchPmXml(access, tenantId, url);
      const parsed = this.parser.parse(xml);
      const rows = digList(parsed, [
        ['Times', 'Time'],
        ['TimeList', 'Time'],
      ]);
      const norm = normalizePmRows(rows);
      const n = norm.length
        ? await this.xeroRepo.upsertSyncedResourcePage(
            clientId,
            PM_RESOURCE.Time,
            norm,
          )
        : 0;
      upsertsByType[PM_RESOURCE.Time] = n;
      okEndpoints += 1;
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 403) anyForbidden = true;
      const msg = e instanceof Error ? e.message : String(e);
      lastErr = msg.slice(0, 500);
      lastStatus = status;
      this.logger.warn({
        msg: 'xpm_time_sync_failed',
        clientId,
        status,
        message: msg,
      });
    }

    const syncSucceeded = !anyForbidden && okEndpoints > 0;
    await this.patchPmMetadata(clientId, {
      ok: syncSucceeded,
      upsertsByType,
      error: anyForbidden ? lastErr ?? 'forbidden' : lastErr,
      httpStatus: lastStatus,
      forbidden: anyForbidden,
      okEndpoints,
      at: new Date().toISOString(),
    });

    return {
      ok: syncSucceeded,
      upsertsByType,
      error: lastErr,
      httpStatus: lastStatus,
    };
  }

  private async patchPmMetadata(
    clientId: string,
    patch: Record<string, unknown>,
  ) {
    await this.integrations.patchConnectionMetadata(clientId, 'XERO', {
      pmSync: patch,
    });
  }

  private async fetchPmXml(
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
          const err = new Error(
            `XPM HTTP ${res.status}: ${text.slice(0, 200)}`,
          ) as Error & { status?: number };
          err.status = res.status;
          throw err;
        }
        attempt += 1;
        const retryAfter = Number(res.headers.get('retry-after') ?? 0);
        const wait = retryAfter > 0 ? retryAfter * 1000 : delayMs;
        await this.sleep(Math.min(15_000, wait + Math.floor(Math.random() * 200)));
        delayMs = Math.min(12_000, delayMs * 2);
        continue;
      }
      if (!res.ok) {
        const err = new Error(
          `XPM HTTP ${res.status}: ${text.slice(0, 200)}`,
        ) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      return text;
    }
  }
}

