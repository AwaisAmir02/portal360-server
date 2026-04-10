import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { XeroClient } from 'xero-node';
import { IntegrationTokenService } from '../integration-token.service';
import { decryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import { XeroPracticeManagerSyncService } from './xero-practice-manager-sync.service';
import { XeroRepository } from './xero.repository';
import { resolveXeroScopesArray, resolveXeroScopesString } from './xero-scopes';

const XERO_RESOURCES = [
  'Contacts',
  'Accounts',
  'Invoices',
  'BankTransactions',
  'CreditNotes',
  'Payments',
  'Items',
] as const;

@Injectable()
export class XeroSyncService {
  private readonly logger = new Logger(XeroSyncService.name);
  private static readonly MAX_RETRIES = 4;

  constructor(
    private readonly config: ConfigService,
    private readonly xeroRepo: XeroRepository,
    private readonly tokens: IntegrationTokenService,
    private readonly xpmSync: XeroPracticeManagerSyncService,
  ) {}

  async syncFull(
    clientId: string,
  ): Promise<{
    resourceTypes: string[];
    totalUpserts: number;
    runSummary: {
      durationMs: number;
      pagesFetched: number;
      retryCount: number;
      failedResources: string[];
      practiceManager?: Record<string, unknown>;
    };
  }> {
    const startedAt = Date.now();
    let pagesFetched = 0;
    let retryCount = 0;
    const failedResources: string[] = [];
    const conn = await this.xeroRepo.findConnection(clientId);
    if (!conn?.externalOrgId) {
      throw new Error('Xero connection or tenant id missing');
    }
    const access = await this.tokens.ensureXeroAccessToken(conn);
    const tenantId = conn.externalOrgId;

    // Xero SDK expects a "token set" on the client.
    // We already refresh access tokens via `IntegrationTokenService`, but we still
    // provide the refresh token into the SDK so it can manage token lifecycles if needed.
    const encryptionKey = this.config
      .get<string>('integrations.encryptionKey')
      ?.trim();
    if (!encryptionKey) {
      throw new Error('INTEGRATION_ENCRYPTION_KEY is not set');
    }
    const connFresh = await this.xeroRepo.findConnection(clientId);
    const accessPlain = connFresh?.accessTokenEnc
      ? decryptIntegrationSecret(connFresh.accessTokenEnc, encryptionKey)
      : access;
    const refreshPlain = connFresh?.refreshTokenEnc
      ? decryptIntegrationSecret(connFresh.refreshTokenEnc, encryptionKey)
      : null;
    const expires_in = connFresh?.tokenExpiresAt
      ? Math.max(
          0,
          Math.floor((connFresh.tokenExpiresAt.getTime() - Date.now()) / 1000),
        )
      : 1800;

    const xeroClient = new XeroClient({
      clientId:
        this.config.get<string>('integrations.xero.clientId')?.trim() ?? '',
      clientSecret:
        this.config.get<string>('integrations.xero.clientSecret')?.trim() ?? '',
      redirectUris: [
        this.config.get<string>('integrations.xero.redirectUri')?.trim() ?? '',
      ].filter(Boolean),
      scopes: resolveXeroScopesArray(),
    });
    await xeroClient.initialize();
    await xeroClient.setTokenSet({
      access_token: accessPlain,
      refresh_token: refreshPlain ?? undefined,
      expires_in,
      token_type: 'Bearer',
      scope: resolveXeroScopesString().split(/\s+/).filter(Boolean),
    } as any);

    let totalUpserts = 0;
    const resourceTypes: string[] = [];
    for (const resource of XERO_RESOURCES) {
      try {
        const result = await this.syncResourcePages(
          clientId,
          tenantId,
          xeroClient,
          resource,
        );
        totalUpserts += result.upserts;
        pagesFetched += result.pagesFetched;
        retryCount += result.retryCount;
        resourceTypes.push(resource);
      } catch {
        failedResources.push(resource);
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
      this.logger.warn({
        msg: 'xero_pm_sync_outer_failed',
        clientId,
        message,
      });
      pmSummary = { ok: false, error: message.slice(0, 500) };
    }

    this.logger.log({
      msg: 'xero_sync_full_done',
      clientId,
      totalUpserts,
      resourceTypes,
    });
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
    const status = Number((err as any)?.response?.statusCode ?? (err as any)?.statusCode ?? 0);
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
        this.logger.warn({
          msg: 'xero_retry_backoff',
          ...meta,
          retries,
          waitMs,
          statusCode: (err as any)?.response?.statusCode ?? (err as any)?.statusCode ?? null,
        });
        await this.sleep(waitMs);
        delayMs = Math.min(12_000, delayMs * 2);
      }
    }
  }

  private async syncResourcePages(
    clientId: string,
    tenantId: string,
    xeroClient: XeroClient,
    resource: string,
  ): Promise<{ upserts: number; pagesFetched: number; retryCount: number }> {
    const bodyKeyByResource: Record<string, string> = {
      Contacts: 'contacts',
      Accounts: 'accounts',
      Invoices: 'invoices',
      BankTransactions: 'bankTransactions',
      CreditNotes: 'creditNotes',
      Payments: 'payments',
      Items: 'items',
    };

    // Some endpoints in xero-node don't support `page` (e.g. Accounts / Items).
    if (resource === 'Accounts') {
      const result = await this.callXeroWithRetry(
        () => xeroClient.accountingApi.getAccounts(tenantId),
        { clientId, resource, op: 'getAccounts' },
      );
      const response = result.data;
      const items = (response as any)?.body?.accounts as
        | Record<string, unknown>[]
        | undefined;
      const upserts =
        items?.length
          ? await this.xeroRepo.upsertSyncedResourcePage(clientId, resource, items)
          : 0;
      return { upserts, pagesFetched: upserts > 0 ? 1 : 0, retryCount: result.retries };
    }

    if (resource === 'Items') {
      // unitdp parameter controls decimal precision.
      const result = await this.callXeroWithRetry(
        () =>
          xeroClient.accountingApi.getItems(
            tenantId,
            undefined,
            undefined,
            undefined,
            4,
          ),
        { clientId, resource, op: 'getItems' },
      );
      const response = result.data;
      const items = (response as any)?.body?.items as
        | Record<string, unknown>[]
        | undefined;
      const upserts =
        items?.length
          ? await this.xeroRepo.upsertSyncedResourcePage(clientId, resource, items)
          : 0;
      return { upserts, pagesFetched: upserts > 0 ? 1 : 0, retryCount: result.retries };
    }

    let page = 1;
    let upserts = 0;
    let pagesFetched = 0;
    let retryCount = 0;
    const maxPages = 200;
    while (page <= maxPages) {
      const bodyKey = bodyKeyByResource[resource];
      let response: unknown;

      if (resource === 'Contacts') {
        const result = await this.callXeroWithRetry(
          () =>
            xeroClient.accountingApi.getContacts(
              tenantId,
              undefined,
              undefined,
              undefined,
              undefined,
              page,
              undefined,
              undefined,
              undefined,
              100,
            ),
          { clientId, resource, op: 'getContacts' },
        );
        response = result.data;
        retryCount += result.retries;
      } else if (resource === 'Invoices') {
        const result = await this.callXeroWithRetry(
          () =>
            xeroClient.accountingApi.getInvoices(
              tenantId,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              page,
              undefined,
              undefined,
              4,
              undefined,
              100,
            ),
          { clientId, resource, op: 'getInvoices' },
        );
        response = result.data;
        retryCount += result.retries;
      } else if (resource === 'CreditNotes') {
        const result = await this.callXeroWithRetry(
          () =>
            xeroClient.accountingApi.getCreditNotes(
              tenantId,
              undefined,
              undefined,
              undefined,
              page,
              4,
              100,
            ),
          { clientId, resource, op: 'getCreditNotes' },
        );
        response = result.data;
        retryCount += result.retries;
      } else if (resource === 'BankTransactions') {
        const result = await this.callXeroWithRetry(
          () =>
            xeroClient.accountingApi.getBankTransactions(
              tenantId,
              undefined,
              undefined,
              undefined,
              page,
              4,
              100,
            ),
          { clientId, resource, op: 'getBankTransactions' },
        );
        response = result.data;
        retryCount += result.retries;
      } else if (resource === 'Payments') {
        const result = await this.callXeroWithRetry(
          () =>
            xeroClient.accountingApi.getPayments(
              tenantId,
              undefined,
              undefined,
              undefined,
              page,
              100,
            ),
          { clientId, resource, op: 'getPayments' },
        );
        response = result.data;
        retryCount += result.retries;
      } else {
        // Should be unreachable due to XERO_RESOURCES list.
        throw new Error(`Unsupported Xero resource: ${resource}`);
      }

      const body = (response as any)?.body ?? {};
      const items = (body[bodyKey] as Record<string, unknown>[]) ?? [];
      if (!Array.isArray(items) || items.length === 0) break;

      const n = await this.xeroRepo.upsertSyncedResourcePage(
        clientId,
        resource,
        items,
      );
      upserts += n;
      pagesFetched += 1;
      if (items.length < 100) break;
      page += 1;
    }

    return { upserts, pagesFetched, retryCount };
  }

  /**
   * Incremental sync path. Xero Accounting API delta sync is not wired yet; we run the same
   * paginated full fetch as {@link syncFull} so jobs complete reliably. Replace with
   * `If-Modified-Since` / change tracking when product requirements define it.
   */
  async syncIncremental(
    clientId: string,
  ): Promise<{
    resourceTypes: string[];
    totalUpserts: number;
    runSummary: {
      durationMs: number;
      pagesFetched: number;
      retryCount: number;
      failedResources: string[];
      practiceManager?: Record<string, unknown>;
    };
  }> {
    return this.syncFull(clientId);
  }
}
