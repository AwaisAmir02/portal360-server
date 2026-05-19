import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { XeroClient } from 'xero-node';
import { IntegrationTokenService } from '../integration-token.service';
import { decryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import { XeroPracticeManagerSyncService } from './xero-practice-manager-sync.service';
import { XeroRepository } from './xero.repository';
import { XeroCompanyRepository } from './xero-company.repository';
import { XeroLoggerService } from './xero-logger.service';
import { XeroOAuthService } from './xero-oauth.service';
import { IntegrationsRepository } from '../integrations.repository';
import {
  parseOrganisationBaseCurrency,
  shouldSyncAccountRecord,
  shouldSyncContactRecord,
  shouldSyncEmployeeRecord,
  shouldSyncItemRecord,
  xeroBaseCurrencyMetadataPatch,
} from './xero-data-integrity.util';

export type SyncFrequency = 'MIN_30' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

const RESOURCE_BY_FREQUENCY: Record<SyncFrequency, string[]> = {
  MIN_30: ['Contacts', 'Invoices', 'Organisation'],
  DAILY: [
    'BankTransactions',
    'Payments',
    'Receipts',
    'CreditNotes',
    'Overpayments',
    'Prepayments',
    'Journals',
    'LinkedTransactions',
  ],
  WEEKLY: ['BatchPayments', 'Items', 'ManualJournals', 'Quotes'],
  MONTHLY: [
    'Accounts',
    'Budgets',
    'ContactGroups',
    'Employees',
    'RepeatingInvoices',
    'Reports/BalanceSheet',
    'Reports/ProfitAndLoss',
    'Reports/TrialBalance',
    'TaxRates',
    'Users',
    'TrackingCategories',
  ],
  YEARLY: ['Currencies'],
};

// Resources whose Xero API endpoints do not support pagination
const NO_PAGINATION = new Set([
  'Accounts',
  'Items',
  'Organisation',
  'TaxRates',
  'Users',
  'Currencies',
  'ContactGroups',
  'TrackingCategories',
  'Budgets',
  'Reports/BalanceSheet',
  'Reports/ProfitAndLoss',
  'Reports/TrialBalance',
]);

// Resources that accept the If-Modified-Since header for incremental/delta sync.
// Only paginated resources are listed here; non-paginated ones are small and always re-fetched.
const IF_MODIFIED_SINCE_SUPPORTED = new Set([
  'Contacts',
  'Invoices',
  'BankTransactions',
  'CreditNotes',
  'Payments',
  'Receipts',
  'Overpayments',
  'Prepayments',
  'ManualJournals',
  'Items',
  'Quotes',
]);

// Maps Xero resource names to the camelCase body key returned by the SDK
const BODY_KEY: Record<string, string> = {
  Contacts: 'contacts',
  Accounts: 'accounts',
  Invoices: 'invoices',
  BankTransactions: 'bankTransactions',
  CreditNotes: 'creditNotes',
  Payments: 'payments',
  Items: 'items',
  Receipts: 'receipts',
  Overpayments: 'overpayments',
  Prepayments: 'prepayments',
  Journals: 'journals',
  LinkedTransactions: 'linkedTransactions',
  BatchPayments: 'batchPayments',
  ManualJournals: 'manualJournals',
  Quotes: 'quotes',
  Organisation: 'organisations',
  Budgets: 'budgets',
  ContactGroups: 'contactGroups',
  Employees: 'employees',
  RepeatingInvoices: 'repeatingInvoices',
  TaxRates: 'taxRates',
  TrackingCategories: 'trackingCategories',
  Users: 'users',
  Currencies: 'currencies',
};

@Injectable()
export class XeroSyncService {
  private readonly logger = new Logger(XeroSyncService.name);
  private static readonly MAX_RETRIES = 4;

  constructor(
    private readonly config: ConfigService,
    private readonly xeroRepo: XeroRepository,
    private readonly companyRepo: XeroCompanyRepository,
    private readonly tokens: IntegrationTokenService,
    private readonly xpmSync: XeroPracticeManagerSyncService,
    private readonly xeroLogger: XeroLoggerService,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly integrationsRepo: IntegrationsRepository,
  ) {}

  async syncFull(clientId: string) {
    const startedAt = Date.now();
    let pagesFetched = 0;
    let retryCount = 0;
    const failedResources: string[] = [];

    const conn = await this.xeroRepo.findConnection(clientId);
    if (!conn?.externalOrgId) throw new Error('Xero connection or tenant id missing');

    const encryptionKey = this.config.get<string>('integrations.encryptionKey')?.trim();
    if (!encryptionKey) throw new Error('INTEGRATION_ENCRYPTION_KEY is not set');

    const freshAccess = await this.tokens.ensureXeroAccessToken(conn);
    const latest = (await this.xeroRepo.findConnection(clientId)) ?? conn;

    const refreshPlain = latest.refreshTokenEnc
      ? decryptIntegrationSecret(latest.refreshTokenEnc, encryptionKey)
      : undefined;
    const expiresIn = latest.tokenExpiresAt
      ? Math.max(0, Math.floor((latest.tokenExpiresAt.getTime() - Date.now()) / 1000))
      : 1800;

    // buildClient() is properly async — initialize() is awaited before the
    // token is set, eliminating the race condition from the previous implementation.
    const xeroClient = await this.xeroOAuth.buildClient(freshAccess, refreshPlain, expiresIn);

    const companies = await this.companyRepo.findAllForClient(clientId);
    const tenantsToSync =
      companies.length > 0
        ? companies
        : [
            {
              tenantId: (latest.externalOrgId ?? conn.externalOrgId)!,
              tenantName: latest.externalOrgName,
            },
          ];

    let totalUpserts = 0;
    const resourceTypes: string[] = [];
    const allResources = Object.values(RESOURCE_BY_FREQUENCY).flat();

    for (const company of tenantsToSync) {
      for (const resource of allResources) {
        try {
          const result = await this.syncResourceForTenant(
            clientId,
            company.tenantId,
            xeroClient,
            resource,
          );
          totalUpserts += result.upserts;
          pagesFetched += result.pagesFetched;
          retryCount += result.retryCount;
          if (!resourceTypes.includes(resource)) resourceTypes.push(resource);
        } catch {
          if (!failedResources.includes(resource)) failedResources.push(resource);
        }
      }
    }

    let pmSummary: Record<string, unknown> = {};
    try {
      const pm = await this.xpmSync.syncPracticeManager(clientId);
      pmSummary = {
        ok: pm.ok,
        upsertsByType: pm.upsertsByType,
        error: pm.error,
        httpStatus: pm.httpStatus,
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.warn({ msg: 'xero_pm_sync_outer_failed', clientId, message });
      pmSummary = { ok: false, error: message.slice(0, 500) };
    }

    this.logger.log({ msg: 'xero_sync_full_done', clientId, totalUpserts, resourceTypes });
    return {
      resourceTypes,
      totalUpserts,
      runSummary: {
        durationMs: Date.now() - startedAt,
        pagesFetched,
        retryCount,
        failedResources,
        practiceManager: pmSummary,
      },
    };
  }

  async syncByFrequency(clientId: string, frequency: SyncFrequency): Promise<void> {
    const conn = await this.xeroRepo.findConnection(clientId);
    if (!conn) return;

    const encryptionKey = this.config.get<string>('integrations.encryptionKey')?.trim();
    if (!encryptionKey) throw new Error('INTEGRATION_ENCRYPTION_KEY is not set');

    const freshAccess = await this.tokens.ensureXeroAccessToken(conn);
    const latest = (await this.xeroRepo.findConnection(clientId)) ?? conn;
    const refreshPlain = latest.refreshTokenEnc
      ? decryptIntegrationSecret(latest.refreshTokenEnc, encryptionKey)
      : undefined;
    const expiresIn = latest.tokenExpiresAt
      ? Math.max(0, Math.floor((latest.tokenExpiresAt.getTime() - Date.now()) / 1000))
      : 1800;

    const xeroClient = await this.xeroOAuth.buildClient(freshAccess, refreshPlain, expiresIn);

    const companies = await this.companyRepo.findAllForClient(clientId);
    const tenantsToSync =
      companies.length > 0
        ? companies
        : [
            {
              tenantId: (latest.externalOrgId ?? conn.externalOrgId)!,
              tenantName: latest.externalOrgName,
            },
          ];

    const resources = RESOURCE_BY_FREQUENCY[frequency] ?? [];

    // Use last successful sync timestamp as the If-Modified-Since cutoff.
    // On first run conn.lastSyncAt is null — falls through to a full page fetch.
    const ifModifiedSince = conn.lastSyncAt ?? undefined;

    for (const company of tenantsToSync) {
      for (const resource of resources) {
        try {
          await this.syncResourceForTenant(
            clientId,
            company.tenantId,
            xeroClient,
            resource,
            ifModifiedSince,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.warn({
            msg: 'xero_resource_sync_failed',
            clientId,
            tenantId: company.tenantId,
            resource,
            error: msg,
          });
          await this.xeroLogger.logEvent({
            clientId,
            tenantId: company.tenantId,
            tenantName: company.tenantName ?? undefined,
            event: 'RESOURCE_SYNC_FAILED',
            status: 'failed',
            resource,
            error: err,
            meta: { triggeredBy: 'cron', cronFrequency: frequency },
          });
        }
      }
      await this.companyRepo.updateLastSync(clientId, company.tenantId);
    }

    // Stamp the connection so the next frequency run uses this moment as its cutoff.
    await this.xeroRepo.updateLastSync(clientId);
  }

  async syncIncremental(clientId: string): ReturnType<typeof this.syncFull> {
    const conn = await this.xeroRepo.findConnection(clientId);
    if (!conn?.lastSyncAt) {
      // No prior sync timestamp → fall back to full sync
      return this.syncFull(clientId);
    }
    // Run all frequency buckets with the last-sync watermark so Xero only
    // returns records modified since the previous successful run.
    const allFrequencies: SyncFrequency[] = ['MIN_30', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
    const startedAt = Date.now();
    for (const freq of allFrequencies) {
      await this.syncByFrequency(clientId, freq);
    }
    return {
      resourceTypes: Object.values(RESOURCE_BY_FREQUENCY).flat(),
      totalUpserts: 0,
      runSummary: {
        durationMs: Date.now() - startedAt,
        pagesFetched: 0,
        retryCount: 0,
        failedResources: [],
        practiceManager: {},
      },
    };
  }

  // ─── Private: resource dispatch ───────────────────────────────────────────────

  private async syncResourceForTenant(
    clientId: string,
    tenantId: string,
    xeroClient: XeroClient,
    resource: string,
    ifModifiedSince?: Date,
  ): Promise<{ upserts: number; pagesFetched: number; retryCount: number }> {
    // Only pass the cutoff for resources that Xero supports it on.
    const since = IF_MODIFIED_SINCE_SUPPORTED.has(resource) ? ifModifiedSince : undefined;
    if (NO_PAGINATION.has(resource)) {
      return this.syncNonPagedResource(clientId, tenantId, xeroClient, resource, since);
    }
    return this.syncPagedResource(clientId, tenantId, xeroClient, resource, since);
  }

  private async syncNonPagedResource(
    clientId: string,
    tenantId: string,
    xeroClient: XeroClient,
    resource: string,
    ifModifiedSince?: Date,
  ): Promise<{ upserts: number; pagesFetched: number; retryCount: number }> {
    try {
      const { data, retries } = await this.callXeroWithRetry(
        () => this.callXeroEndpoint(xeroClient, tenantId, resource, undefined, ifModifiedSince),
        { clientId, resource, op: resource },
      );
      const body = (data as any)?.body ?? {};
      const bodyKey = BODY_KEY[resource] ?? resource.toLowerCase();
      let items = body[bodyKey] as Record<string, unknown>[] | undefined;

      if (!items && resource.startsWith('Reports/')) {
        const rpt = body['reports']?.[0] ?? body['Reports']?.[0];
        items = rpt ? [rpt] : [];
      }

      if (!Array.isArray(items) || items.length === 0) {
        return { upserts: 0, pagesFetched: 0, retryCount: retries };
      }
      const filtered = this.filterSyncItems(resource, items);
      if (filtered.length === 0) {
        return { upserts: 0, pagesFetched: 0, retryCount: retries };
      }
      const upserts = await this.xeroRepo.upsertSyncedResourcePage(clientId, resource, filtered);
      await this.persistOrganisationBaseCurrency(clientId, resource, filtered);
      return { upserts, pagesFetched: 1, retryCount: retries };
    } catch {
      return { upserts: 0, pagesFetched: 0, retryCount: 0 };
    }
  }

  private async syncPagedResource(
    clientId: string,
    tenantId: string,
    xeroClient: XeroClient,
    resource: string,
    ifModifiedSince?: Date,
  ): Promise<{ upserts: number; pagesFetched: number; retryCount: number }> {
    let page = 1;
    let upserts = 0;
    let pagesFetched = 0;
    let retryCount = 0;
    const maxPages = 200;
    const bodyKey = BODY_KEY[resource] ?? resource.toLowerCase();

    while (page <= maxPages) {
      const { data, retries } = await this.callXeroWithRetry(
        () => this.callXeroEndpoint(xeroClient, tenantId, resource, page, ifModifiedSince),
        { clientId, resource, op: `${resource}_page_${page}` },
      );
      retryCount += retries;
      const body = (data as any)?.body ?? {};
      const items = (body[bodyKey] as Record<string, unknown>[]) ?? [];
      if (!Array.isArray(items) || items.length === 0) break;
      const filtered = this.filterSyncItems(resource, items);
      if (filtered.length === 0) {
        if (items.length < 100) break;
        page += 1;
        await this.sleep(200);
        continue;
      }
      const n = await this.xeroRepo.upsertSyncedResourcePage(clientId, resource, filtered);
      await this.persistOrganisationBaseCurrency(clientId, resource, filtered);
      upserts += n;
      pagesFetched += 1;
      if (items.length < 100) break;
      page += 1;
      await this.sleep(200);
    }
    return { upserts, pagesFetched, retryCount };
  }

  // ─── Private: SDK endpoint dispatch ──────────────────────────────────────────

  private callXeroEndpoint(
    xeroClient: XeroClient,
    tenantId: string,
    resource: string,
    page?: number,
    ifModifiedSince?: Date,
  ): Promise<unknown> {
    const api = xeroClient.accountingApi;
    // ifModifiedSince is passed only for resources listed in IF_MODIFIED_SINCE_SUPPORTED
    // (enforced by syncResourceForTenant). Non-supported resources always receive undefined.
    const ims = ifModifiedSince;
    switch (resource) {
      case 'Contacts':
        return api.getContacts(tenantId, ims, undefined, undefined, undefined, page, undefined, undefined, undefined, 100);
      case 'Invoices':
        return api.getInvoices(tenantId, ims, undefined, undefined, undefined, undefined, undefined, undefined, page, undefined, undefined, 4, undefined, 100);
      case 'BankTransactions':
        return api.getBankTransactions(tenantId, ims, undefined, undefined, page, 4, 100);
      case 'CreditNotes':
        return api.getCreditNotes(tenantId, ims, undefined, undefined, page, 4, 100);
      case 'Payments':
        return api.getPayments(tenantId, ims, undefined, undefined, page, 100);
      case 'Receipts':
        return api.getReceipts(tenantId, ims, undefined, undefined, 4);
      case 'Overpayments':
        return api.getOverpayments(tenantId, ims, undefined, undefined, page, 4, 100);
      case 'Prepayments':
        return api.getPrepayments(tenantId, ims, undefined, undefined, page, 4, 100);
      case 'Journals':
        return api.getJournals(tenantId, undefined, page);
      case 'LinkedTransactions':
        return api.getLinkedTransactions(tenantId, undefined, undefined, undefined, undefined, undefined, page ? String(page) : undefined);
      case 'BatchPayments':
        return api.getBatchPayments(tenantId);
      case 'Items':
        return api.getItems(tenantId, ims, undefined, undefined, 4);
      case 'ManualJournals':
        return api.getManualJournals(tenantId, ims, undefined, undefined, page);
      case 'Quotes':
        return api.getQuotes(tenantId, ims, undefined, undefined, undefined, undefined, undefined, undefined, undefined, page ? String(page) : undefined, '100');
      case 'Accounts':
        return api.getAccounts(tenantId);
      case 'Budgets':
        return api.getBudgets(tenantId);
      case 'ContactGroups':
        return api.getContactGroups(tenantId);
      case 'Employees':
        return api.getEmployees(tenantId);
      case 'RepeatingInvoices':
        return api.getRepeatingInvoices(tenantId);
      case 'Organisation':
        return api.getOrganisations(tenantId);
      case 'TaxRates':
        return api.getTaxRates(tenantId);
      case 'TrackingCategories':
        return api.getTrackingCategories(tenantId);
      case 'Users':
        return api.getUsers(tenantId);
      case 'Currencies':
        return api.getCurrencies(tenantId);
      case 'Reports/BalanceSheet':
        return api.getReportBalanceSheet(tenantId);
      case 'Reports/ProfitAndLoss':
        return api.getReportProfitAndLoss(tenantId);
      case 'Reports/TrialBalance':
        return api.getReportTrialBalance(tenantId);
      default:
        return Promise.reject(new Error(`Unsupported Xero resource: ${resource}`));
    }
  }

  // ─── Private: retry + helpers ─────────────────────────────────────────────────

  /** Exclude archived contacts and inactive accounts from the local cache (Xero cert data integrity). */
  private filterSyncItems(
    resource: string,
    items: Record<string, unknown>[],
  ): Record<string, unknown>[] {
    if (resource === 'Contacts') {
      return items.filter(shouldSyncContactRecord);
    }
    if (resource === 'Accounts') {
      return items.filter(shouldSyncAccountRecord);
    }
    if (resource === 'Items') {
      return items.filter(shouldSyncItemRecord);
    }
    if (resource === 'Employees') {
      return items.filter(shouldSyncEmployeeRecord);
    }
    return items;
  }

  private async persistOrganisationBaseCurrency(
    clientId: string,
    resource: string,
    items: Record<string, unknown>[],
  ): Promise<void> {
    if (resource !== 'Organisation' || items.length === 0) return;
    const code = parseOrganisationBaseCurrency(items[0]);
    if (!code) return;
    try {
      await this.integrationsRepo.patchConnectionMetadata(
        clientId,
        'XERO',
        xeroBaseCurrencyMetadataPatch(code),
      );
    } catch (err) {
      this.logger.warn({
        msg: 'xero_base_currency_patch_failed',
        clientId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private getRetryAfterMs(err: unknown): number | null {
    const headers = (err as any)?.response?.headers as
      | Record<string, string | number | undefined>
      | undefined;
    const retryAfter = headers?.['retry-after'] ?? headers?.['Retry-After'];
    if (!retryAfter) return null;
    const sec = Number(retryAfter);
    if (Number.isFinite(sec) && sec > 0) return sec * 1000;
    return null;
  }

  private isRetryable(err: unknown): boolean {
    const status = Number(
      (err as any)?.response?.statusCode ?? (err as any)?.statusCode ?? 0,
    );
    return status === 429 || status >= 500;
  }

  private async callXeroWithRetry<T>(
    fn: () => Promise<T>,
    meta: { clientId: string; resource: string; op: string },
  ): Promise<{ data: T; retries: number }> {
    let retries = 0;
    let delayMs = 800;
    for (;;) {
      try {
        return { data: await fn(), retries };
      } catch (err) {
        if (!this.isRetryable(err) || retries >= XeroSyncService.MAX_RETRIES) {
          throw err;
        }
        retries += 1;
        const retryAfterMs = this.getRetryAfterMs(err);
        const jitter = Math.floor(Math.random() * 250);
        const waitMs = Math.min(15_000, retryAfterMs ?? delayMs + jitter);
        this.logger.warn({ msg: 'xero_retry_backoff', ...meta, retries, waitMs });
        await this.sleep(waitMs);
        delayMs = Math.min(12_000, delayMs * 2);
      }
    }
  }
}
