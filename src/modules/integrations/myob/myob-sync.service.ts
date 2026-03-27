import { Injectable, Logger } from '@nestjs/common';
import { IntegrationTokenService } from '../integration-token.service';
import { MyobOAuthService } from './myob-oauth.service';
import { MyobRepository } from './myob.repository';

type MyobMetadata = {
  companyFileUri?: string;
  companyFileId?: string;
  companyFileName?: string;
  businessId?: string;
};

@Injectable()
export class MyobSyncService {
  private readonly logger = new Logger(MyobSyncService.name);

  constructor(
    private readonly myobRepo: MyobRepository,
    private readonly tokens: IntegrationTokenService,
    private readonly myobOAuth: MyobOAuthService,
  ) {}

  async syncFull(
    clientId: string,
  ): Promise<{ resourceTypes: string[]; totalUpserts: number }> {
    const conn = await this.myobRepo.findConnection(clientId);
    if (!conn) throw new Error('MYOB connection missing');
    const meta = (conn.metadata ?? {}) as MyobMetadata;
    const baseUri = meta.companyFileUri?.replace(/\/$/, '');
    if (!baseUri) {
      throw new Error('MYOB company file not configured; reconnect MYOB.');
    }
    const access = await this.tokens.ensureMyobAccessToken(conn);
    const headers = this.myobOAuth.apiHeaders(access);

    let totalUpserts = 0;
    const resourceTypes: string[] = [];

    const nCustomer = await this.syncODataPaged(
      clientId,
      headers,
      'Contact_Customer',
      `${baseUri}/Contact/Customer`,
    );
    totalUpserts += nCustomer;
    resourceTypes.push('Contact_Customer');

    const nSupplier = await this.syncODataPaged(
      clientId,
      headers,
      'Contact_Supplier',
      `${baseUri}/Contact/Supplier`,
    );
    totalUpserts += nSupplier;
    resourceTypes.push('Contact_Supplier');

    this.logger.log({
      msg: 'myob_sync_full_done',
      clientId,
      totalUpserts,
      resourceTypes,
    });
    return { resourceTypes, totalUpserts };
  }

  private async syncODataPaged(
    clientId: string,
    headers: Record<string, string>,
    resourceType: string,
    firstUrl: string,
  ): Promise<number> {
    let url: string | null = `${firstUrl}?$top=100`;
    let upserts = 0;
    let guard = 0;
    while (url && guard < 500) {
      guard += 1;
      const res = await fetch(url, { headers });
      if (!res.ok) {
        const t = await res.text();
        this.logger.warn({
          msg: 'myob_page_failed',
          url,
          status: res.status,
          text: t.slice(0, 300),
        });
        break;
      }
      const data = (await res.json()) as {
        Items?: Record<string, unknown>[];
        NextPageLink?: string;
      };
      const items = data.Items ?? [];
      const n = await this.myobRepo.upsertSyncedResourcePage(
        clientId,
        resourceType,
        items,
      );
      upserts += n;
      url = data.NextPageLink ?? null;
    }
    return upserts;
  }
}
