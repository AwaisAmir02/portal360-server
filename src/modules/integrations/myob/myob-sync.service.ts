import { Injectable, Logger } from '@nestjs/common';
import { IntegrationTokenService } from '../integration-token.service';
import { MyobOAuthService } from './myob-oauth.service';
import { MyobRepository } from './myob.repository';

type MyobMetadata = {
  companyFileUri?: string;
  companyFileId?: string;
  companyFileName?: string;
};

type SyncEndpointConfig = {
  readonly resource: string;
  readonly endpoint: string;
};

export type MyobSyncResourceResult = {
  resource: string;
  count: number;
  status: 'success' | 'failed';
  error?: string;
};

export type MyobSyncFullResult = {
  resourceTypes: string[];
  totalUpserts: number;
  results: MyobSyncResourceResult[];
};

const MYOB_SYNC_ENDPOINTS: SyncEndpointConfig[] = [
  { resource: 'Customers', endpoint: 'Contact/Customer' },
  { resource: 'Suppliers', endpoint: 'Contact/Supplier' },
  { resource: 'Personal', endpoint: 'Contact/Personal' },
  { resource: 'Employees', endpoint: 'Contact/Employee' },
  { resource: 'Invoices', endpoint: 'Sale/Invoice' },
  { resource: 'Bills', endpoint: 'Purchase/Bill' },
  { resource: 'Accounts', endpoint: 'GeneralLedger/Account' },
  { resource: 'Job', endpoint: 'GeneralLedger/Job' },
  { resource: 'Category', endpoint: 'GeneralLedger/Category' },
  { resource: 'TaxCode', endpoint: 'GeneralLedger/TaxCode' },
  { resource: 'JournalTransactions', endpoint: 'GeneralLedger/JournalTransaction' },
  { resource: 'GeneralJournal', endpoint: 'GeneralLedger/GeneralJournal' },
  { resource: 'Items', endpoint: 'Inventory/Item' },
  { resource: 'InventoryAdjustment', endpoint: 'Inventory/Adjustment' },
  { resource: 'ReceiveMoneyTxn', endpoint: 'Banking/ReceiveMoneyTxn' },
  { resource: 'SpendMoneyTxn', endpoint: 'Banking/SpendMoneyTxn' },
  { resource: 'ProfitAndLossSummary', endpoint: 'Report/ProfitAndLossSummary' },
  { resource: 'BalanceSheetSummary', endpoint: 'Report/BalanceSheetSummary' },
  { resource: 'CompanyInfo', endpoint: 'Company' },
];

/** Resources that return a single JSON object (no pagination, no Items array). */
const SINGLE_PAGE_RESOURCES = new Set([
  'ProfitAndLossSummary',
  'BalanceSheetSummary',
  'CompanyInfo',
]);

const MAX_RETRIES = 5;
const RESOURCE_DELAY_MS = 500;
const MAX_PAGINATION_GUARD = 500;

@Injectable()
export class MyobSyncService {
  private readonly logger = new Logger(MyobSyncService.name);

  constructor(
    private readonly myobRepo: MyobRepository,
    private readonly tokens: IntegrationTokenService,
    private readonly myobOAuth: MyobOAuthService,
  ) {}

  async syncFull(clientId: string): Promise<MyobSyncFullResult> {
    const conn = await this.myobRepo.findConnection(clientId);
    if (!conn) throw new Error('MYOB connection missing');

    const meta = (conn.metadata ?? {}) as MyobMetadata;
    const baseUri = meta.companyFileUri?.replace(/\/$/, '');
    if (!baseUri) {
      throw new Error(
        'MYOB company file not configured. Reconnect MYOB and select a company file.',
      );
    }

    const access = await this.tokens.ensureMyobAccessToken(conn);
    const headers = this.myobOAuth.apiHeaders(access);
    const businessId = conn.externalOrgId;

    let totalUpserts = 0;
    const resourceTypes: string[] = [];
    const results: MyobSyncResourceResult[] = [];

    for (const { resource, endpoint } of MYOB_SYNC_ENDPOINTS) {
      let firstUrl = `${baseUri}/${endpoint}`;

      // Inject required query params for financial reports (400 without them)
      if (resource === 'ProfitAndLossSummary') {
        const now = new Date();
        const endDate = now.toISOString().split('T')[0];
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        const startDate = thirtyDaysAgo.toISOString().split('T')[0];
        firstUrl += `?StartDate=${startDate}&EndDate=${endDate}&ReportingBasis=Accrual&YearEndAdjust=false`;
      } else if (resource === 'BalanceSheetSummary') {
        const asOfDate = new Date().toISOString().split('T')[0];
        firstUrl += `?AsOfDate=${asOfDate}&ReportingBasis=Accrual&YearEndAdjust=false`;
      }

      try {
        const count = SINGLE_PAGE_RESOURCES.has(resource)
          ? await this.syncSinglePage(clientId, headers, resource, firstUrl, businessId)
          : await this.syncODataPaged(clientId, headers, resource, firstUrl, businessId);

        results.push({ resource, count, status: 'success' });
        resourceTypes.push(resource);
        totalUpserts += count;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn({ msg: 'myob_sync_resource_failed', clientId, resource, message });
        results.push({ resource, count: 0, status: 'failed', error: message });
      }

      // Rate-limit mitigation: pause between resources to prevent 429 bursts
      await new Promise<void>((resolve) => setTimeout(resolve, RESOURCE_DELAY_MS));
    }

    this.logger.log({
      msg: 'myob_sync_full_done',
      clientId,
      totalUpserts,
      resourceCount: resourceTypes.length,
    });
    return { resourceTypes, totalUpserts, results };
  }

  // ─── Private: single-page resources (reports, company info) ──────────────

  private async syncSinglePage(
    clientId: string,
    headers: Record<string, string>,
    resource: string,
    url: string,
    businessId: string | null | undefined,
  ): Promise<number> {
    const res = await this.fetchWithRetry(url, headers);
    if (!res.ok) {
      const body = await res.text();
      this.logger.warn({
        msg: 'myob_single_page_failed',
        resource,
        status: res.status,
        body: body.slice(0, 300),
      });
      return 0;
    }

    const data = (await res.json()) as Record<string, unknown>;
    // Reports return a root object; contacts/items use an Items array
    const raw: Record<string, unknown>[] = Array.isArray(data)
      ? data
      : Array.isArray(data['Items'])
        ? (data['Items'] as Record<string, unknown>[])
        : [data];

    if (!raw.length) return 0;

    const rows = raw.map((item, idx) => ({
      externalId: this.stableUid(item, resource, businessId, idx),
      payload: item,
    }));

    return this.myobRepo.upsertSyncedResourceRows(clientId, resource, rows);
  }

  // ─── Private: OData paginated resources ──────────────────────────────────

  private async syncODataPaged(
    clientId: string,
    headers: Record<string, string>,
    resource: string,
    firstUrl: string,
    businessId: string | null | undefined,
  ): Promise<number> {
    // Add $top only if no query string already present
    let url: string | null = firstUrl.includes('?') ? firstUrl : `${firstUrl}?$top=100`;
    let upserts = 0;
    let guard = 0;

    while (url && guard < MAX_PAGINATION_GUARD) {
      guard += 1;
      const res = await this.fetchWithRetry(url, headers);

      // 404 on a pagination URL means all records have been fetched
      if (res.status === 404) {
        const isPaginationUrl = url.includes('$skip=') || url.includes('skip=');
        if (isPaginationUrl) {
          this.logger.debug({ msg: 'myob_pagination_end_404', resource, pages: guard });
        } else {
          const body = await res.text();
          this.logger.warn({ msg: 'myob_404', resource, url, body: body.slice(0, 200) });
        }
        break;
      }

      if (!res.ok) {
        const body = await res.text();
        this.logger.warn({
          msg: 'myob_page_failed',
          resource,
          status: res.status,
          body: body.slice(0, 200),
        });
        break;
      }

      const data = (await res.json()) as {
        Items?: Record<string, unknown>[];
        NextPageLink?: string;
      };

      const items = data.Items ?? [];
      if (!items.length) break;

      const rows = items.map((item, idx) => ({
        externalId: this.stableUid(item, resource, businessId, idx),
        payload: item,
      }));

      if (rows.length) {
        const n = await this.myobRepo.upsertSyncedResourceRows(clientId, resource, rows);
        upserts += n;
      }

      url = data.NextPageLink ?? null;
    }

    return upserts;
  }

  // ─── Private: helpers ────────────────────────────────────────────────────

  /**
   * Generate a stable, idempotent UID for each MYOB record.
   * Standard records have a UID field; reports and singletons get a deterministic key.
   */
  private stableUid(
    item: Record<string, unknown>,
    resource: string,
    businessId: string | null | undefined,
    idx: number,
  ): string {
    if (typeof item['UID'] === 'string' && item['UID']) return item['UID'];
    if (typeof item['Id'] === 'string' && item['Id']) return item['Id'];
    if (resource.includes('Summary')) return `Report_${resource}_${businessId ?? 'unknown'}`;
    if (resource === 'CompanyInfo') return `Company_${businessId ?? 'unknown'}`;
    return `Resource_${resource}_${businessId ?? 'unknown'}_${idx}`;
  }

  /**
   * Retry fetch with exponential backoff for 429 (rate limit) and 5xx (server error).
   * Up to MAX_RETRIES attempts before returning the final failing response.
   */
  private async fetchWithRetry(
    url: string,
    headers: Record<string, string>,
  ): Promise<Response> {
    let attempt = 0;
    for (;;) {
      const res = await fetch(url, { headers });
      if (attempt < MAX_RETRIES && (res.status === 429 || res.status >= 500)) {
        attempt++;
        const retryAfterHeader = res.headers.get('retry-after');
        const delay =
          res.status === 429
            ? (parseInt(retryAfterHeader ?? '5', 10) * 1000) || 5000
            : 2000 * attempt;
        this.logger.warn({
          msg: 'myob_retry',
          url,
          status: res.status,
          attempt,
          delayMs: delay,
        });
        await new Promise<void>((r) => setTimeout(r, delay));
        continue;
      }
      return res;
    }
  }
}
