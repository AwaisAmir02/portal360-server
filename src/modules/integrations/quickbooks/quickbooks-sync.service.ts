import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { IntegrationConnection } from '@prisma/client';
import { asArray, isRecord } from '../mapping/json-guards';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationsRepository } from '../integrations.repository';
import { QuickbooksRepository } from './quickbooks.repository';

const QB_MINOR_VERSION = 73;

type QbMetadata = { useSandbox?: boolean };

export type QbSyncFrequency = 'MIN_30' | 'DAILY' | 'WEEKLY';

export const QB_ALL_RESOURCES = [
  'Customer',
  'Vendor',
  'Invoice',
  'Bill',
  'Item',
  'Account',
  'Payment',
  'CreditMemo',
  'Purchase',
  'PurchaseOrder',
  'JournalEntry',
  'Department',
  'Class',
  'TaxCode',
  'TaxRate',
  'BillPayment',
  'Employee',
] as const;

const FREQUENCY_RESOURCES: Record<QbSyncFrequency, readonly string[]> = {
  MIN_30: ['Customer', 'Invoice', 'Vendor'],
  DAILY: [
    'Bill',
    'Item',
    'Account',
    'Payment',
    'CreditMemo',
    'Purchase',
    'PurchaseOrder',
    'JournalEntry',
  ],
  WEEKLY: ['Department', 'Class', 'TaxCode', 'TaxRate', 'BillPayment', 'Employee'],
};

@Injectable()
export class QuickbooksSyncService {
  private readonly logger = new Logger(QuickbooksSyncService.name);

  constructor(
    private readonly qbRepo: QuickbooksRepository,
    private readonly integrations: IntegrationsRepository,
    private readonly tokens: IntegrationTokenService,
    private readonly config: ConfigService,
  ) {}

  private resolveUseSandbox(conn: IntegrationConnection | null): boolean {
    const meta = (conn?.metadata ?? {}) as QbMetadata;
    if (typeof meta.useSandbox === 'boolean') return meta.useSandbox;
    return this.config.get<boolean>('integrations.quickbooks.useSandbox') !== false;
  }

  private apiBaseUrl(useSandbox: boolean): string {
    return useSandbox
      ? 'https://sandbox-quickbooks.api.intuit.com'
      : 'https://quickbooks.api.intuit.com';
  }

  // ─── Full Sync ─────────────────────────────────────────────────────────────

  async syncFull(clientId: string): Promise<{ resourceTypes: string[]; totalUpserts: number }> {
    const conn = await this.qbRepo.findConnection(clientId);
    if (!conn?.externalOrgId) throw new Error('QuickBooks connection or realm id missing');

    const access = await this.tokens.ensureQuickbooksAccessToken(conn);
    const realmId = conn.externalOrgId;
    const base = this.apiBaseUrl(this.resolveUseSandbox(conn));
    const resourceTypes: string[] = [];
    let totalUpserts = 0;

    // CompanyInfo first so we can cache the company name
    try {
      const n = await this.syncCompanyInfo(clientId, base, realmId, access);
      totalUpserts += n;
      resourceTypes.push('CompanyInfo');

      // Cache company name in connection metadata
      const [companyRecords] = await this.integrations.findSyncedRecordsPage(
        clientId,
        'QUICKBOOKS',
        'CompanyInfo',
        0,
        1,
      );
      const info = companyRecords[0]?.payload as Record<string, unknown> | undefined;
      if (info?.CompanyName) {
        await this.integrations.patchConnectionMetadata(clientId, 'QUICKBOOKS', {
          companyName: String(info.CompanyName),
        });
      }
    } catch (err) {
      this.logger.warn({
        msg: 'quickbooks_sync_companyinfo_failed',
        clientId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    for (const resource of QB_ALL_RESOURCES) {
      try {
        const n = await this.syncQueryPaged(clientId, base, realmId, access, resource, resource);
        totalUpserts += n;
        resourceTypes.push(resource);
      } catch (err) {
        this.logger.warn({
          msg: 'quickbooks_sync_resource_failed',
          clientId,
          resource,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    await this.integrations.updateManyLastSync(clientId, 'QUICKBOOKS', {
      lastSyncAt: new Date(),
      lastSyncError: null,
    });

    this.logger.log({ msg: 'quickbooks_sync_full_done', clientId, totalUpserts, resourceTypes });
    return { resourceTypes, totalUpserts };
  }

  // ─── Frequency-based Sync ──────────────────────────────────────────────────

  async syncByFrequency(clientId: string, frequency: QbSyncFrequency): Promise<void> {
    const conn = await this.qbRepo.findConnection(clientId);
    if (!conn?.externalOrgId) throw new Error('QuickBooks connection or realm id missing');

    const access = await this.tokens.ensureQuickbooksAccessToken(conn);
    const realmId = conn.externalOrgId;
    const base = this.apiBaseUrl(this.resolveUseSandbox(conn));
    const resources = FREQUENCY_RESOURCES[frequency];

    for (const resource of resources) {
      try {
        await this.syncQueryPaged(clientId, base, realmId, access, resource, resource);
      } catch (err) {
        this.logger.warn({
          msg: `quickbooks_sync_${frequency.toLowerCase()}_resource_failed`,
          clientId,
          resource,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    await this.integrations.updateManyLastSync(clientId, 'QUICKBOOKS', { lastSyncAt: new Date() });
  }

  // ─── Single Resource Sync (used by webhook) ────────────────────────────────

  async syncSingleResource(
    clientId: string,
    resourceType: string,
    queryOverride?: string,
  ): Promise<number> {
    const conn = await this.qbRepo.findConnection(clientId);
    if (!conn?.externalOrgId) throw new Error('QuickBooks connection or realm id missing');

    const access = await this.tokens.ensureQuickbooksAccessToken(conn);
    const realmId = conn.externalOrgId;
    const base = this.apiBaseUrl(this.resolveUseSandbox(conn));
    return this.syncQueryPaged(clientId, base, realmId, access, resourceType, resourceType, queryOverride);
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  private async syncCompanyInfo(
    clientId: string,
    base: string,
    realmId: string,
    access: string,
  ): Promise<number> {
    const url = `${base}/v3/company/${realmId}/companyinfo/${realmId}?minorversion=${QB_MINOR_VERSION}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${access}`, Accept: 'application/json' },
    });
    if (!res.ok) {
      const text = await res.text();
      this.logger.warn({
        msg: 'quickbooks_companyinfo_failed',
        status: res.status,
        text: text.slice(0, 400),
      });
      throw new Error(`QuickBooks CompanyInfo request failed (${res.status})`);
    }
    const json = (await res.json()) as { CompanyInfo?: Record<string, unknown> };
    const companyInfo = json.CompanyInfo;
    if (!companyInfo || typeof companyInfo !== 'object') {
      throw new Error('QuickBooks CompanyInfo missing in API response');
    }
    return this.integrations.upsertSyncedRows(clientId, 'QUICKBOOKS', 'CompanyInfo', [
      { externalId: realmId, payload: companyInfo as Prisma.InputJsonValue },
    ]);
  }

  /** Paginated SQL query against QBO (max 1000 rows per request per Intuit docs). */
  private async syncQueryPaged(
    clientId: string,
    base: string,
    realmId: string,
    access: string,
    entityName: string,
    resourceType: string,
    queryOverride?: string,
  ): Promise<number> {
    const maxResults = 1000;
    let start = 1;
    let upserts = 0;
    let guard = 0;

    while (guard < 500) {
      guard += 1;
      const query =
        queryOverride ??
        `select * from ${entityName} startposition ${start} maxresults ${maxResults}`;
      const url = `${base}/v3/company/${realmId}/query?query=${encodeURIComponent(query)}&minorversion=${QB_MINOR_VERSION}`;

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${access}`, Accept: 'application/json' },
      });

      if (!res.ok) {
        const text = await res.text();
        this.logger.warn({
          msg: 'quickbooks_query_failed',
          entityName,
          start,
          status: res.status,
          text: text.slice(0, 400),
        });
        break;
      }

      const json = (await res.json()) as { QueryResponse?: Record<string, unknown> };
      const qr = json.QueryResponse;
      if (!qr || !isRecord(qr)) break;

      const raw = qr[entityName];
      const rows = asArray<Record<string, unknown>>(raw).filter(isRecord);
      if (rows.length === 0) break;

      const batch: Array<{ externalId: string; payload: Prisma.InputJsonValue }> = [];
      for (const row of rows) {
        const idRaw = row.Id;
        const id = idRaw != null && String(idRaw).trim() ? String(idRaw) : null;
        if (!id) continue;
        batch.push({ externalId: id, payload: row as Prisma.InputJsonValue });
      }

      if (batch.length) {
        upserts += await this.integrations.upsertSyncedRows(
          clientId,
          'QUICKBOOKS',
          resourceType,
          batch,
        );
      }

      // If a queryOverride is provided it's a targeted single-record query — stop after first page
      if (rows.length < maxResults || queryOverride) break;
      start += rows.length;
    }

    return upserts;
  }
}
