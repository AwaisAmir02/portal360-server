import { Injectable, Logger } from '@nestjs/common';
import { IntegrationTokenService } from '../integration-token.service';
import { XeroRepository } from './xero.repository';

const XERO_API = 'https://api.xero.com/api.xro/2.0';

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

  constructor(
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
    let totalUpserts = 0;
    const resourceTypes: string[] = [];
    for (const resource of XERO_RESOURCES) {
      const n = await this.syncResourcePages(
        clientId,
        access,
        tenantId,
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
    accessToken: string,
    tenantId: string,
    resource: string,
  ): Promise<number> {
    let page = 1;
    let upserts = 0;
    const maxPages = 200;
    while (page <= maxPages) {
      const url = `${XERO_API}/${resource}?page=${page}`;
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'xero-tenant-id': tenantId,
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        const text = await res.text();
        this.logger.warn({
          msg: 'xero_page_failed',
          resource,
          page,
          status: res.status,
          text: text.slice(0, 200),
        });
        break;
      }
      const data = (await res.json()) as Record<string, unknown>;
      const items = (data[resource] as Record<string, unknown>[]) ?? [];
      if (!Array.isArray(items) || items.length === 0) {
        break;
      }
      const n = await this.xeroRepo.upsertSyncedResourcePage(
        clientId,
        resource,
        items,
      );
      upserts += n;
      if (items.length < 100) {
        break;
      }
      page += 1;
    }
    return upserts;
  }
}
