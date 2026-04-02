import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { XeroClient } from 'xero-node';
import { IntegrationTokenService } from '../integration-token.service';
import { decryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import { XeroRepository } from './xero.repository';

const XERO_RESOURCES = [
  'Contacts',
  'Accounts',
  'Invoices',
  'BankTransactions',
  'CreditNotes',
  'Payments',
  'Items',
] as const;

// Used only if `XERO_SCOPES` env is not set.
const DEFAULT_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'accounting.settings',
  'accounting.transactions',
  'accounting.contacts',
].join(' ');

@Injectable()
export class XeroSyncService {
  private readonly logger = new Logger(XeroSyncService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly xeroRepo: XeroRepository,
    private readonly tokens: IntegrationTokenService,
  ) {}

  async syncFull(
    clientId: string,
  ): Promise<{ resourceTypes: string[]; totalUpserts: number }> {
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
        this.config.get<string>('integrations.xero.redirectUri')?.trim() ??
          'http://localhost:4000/api/integrations/xero/callback',
      ],
      scopes: (process.env.XERO_SCOPES?.trim() || DEFAULT_SCOPES).split(' '),
    });
    await xeroClient.initialize();
    await xeroClient.setTokenSet({
      access_token: accessPlain,
      refresh_token: refreshPlain ?? undefined,
      expires_in,
      token_type: 'Bearer',
      scope: (process.env.XERO_SCOPES?.trim() || DEFAULT_SCOPES)
        .split(' ')
        .filter(Boolean),
    } as any);

    let totalUpserts = 0;
    const resourceTypes: string[] = [];
    for (const resource of XERO_RESOURCES) {
      const n = await this.syncResourcePages(
        clientId,
        tenantId,
        xeroClient,
        resource,
      );
      totalUpserts += n;
      resourceTypes.push(resource);
    }
    this.logger.log({
      msg: 'xero_sync_full_done',
      clientId,
      totalUpserts,
      resourceTypes,
    });
    return { resourceTypes, totalUpserts };
  }

  private async syncResourcePages(
    clientId: string,
    tenantId: string,
    xeroClient: XeroClient,
    resource: string,
  ): Promise<number> {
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
      const response = await xeroClient.accountingApi.getAccounts(tenantId);
      const items = (response as any)?.body?.accounts as
        | Record<string, unknown>[]
        | undefined;
      return items?.length
        ? this.xeroRepo.upsertSyncedResourcePage(clientId, resource, items)
        : 0;
    }

    if (resource === 'Items') {
      // unitdp parameter controls decimal precision.
      const response = await xeroClient.accountingApi.getItems(
        tenantId,
        undefined,
        undefined,
        undefined,
        4,
      );
      const items = (response as any)?.body?.items as
        | Record<string, unknown>[]
        | undefined;
      return items?.length
        ? this.xeroRepo.upsertSyncedResourcePage(clientId, resource, items)
        : 0;
    }

    let page = 1;
    let upserts = 0;
    const maxPages = 200;
    while (page <= maxPages) {
      const bodyKey = bodyKeyByResource[resource];
      let response: unknown;

      if (resource === 'Contacts') {
        response = await xeroClient.accountingApi.getContacts(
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
        );
      } else if (resource === 'Invoices') {
        response = await xeroClient.accountingApi.getInvoices(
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
        );
      } else if (resource === 'CreditNotes') {
        response = await xeroClient.accountingApi.getCreditNotes(
          tenantId,
          undefined,
          undefined,
          undefined,
          page,
          4,
          100,
        );
      } else if (resource === 'BankTransactions') {
        response = await xeroClient.accountingApi.getBankTransactions(
          tenantId,
          undefined,
          undefined,
          undefined,
          page,
          4,
          100,
        );
      } else if (resource === 'Payments') {
        response = await xeroClient.accountingApi.getPayments(
          tenantId,
          undefined,
          undefined,
          undefined,
          page,
          100,
        );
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
      if (items.length < 100) break;
      page += 1;
    }

    return upserts;
  }
}
