import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { IntegrationConnection } from '@prisma/client';
import { asArray, isRecord } from '../mapping/json-guards';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationsRepository } from '../integrations.repository';
import { QuickbooksRepository } from './quickbooks.repository';

type QbMetadata = { useSandbox?: boolean };

type QbQueryEntity = 'Customer' | 'Invoice';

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
    if (typeof meta.useSandbox === 'boolean') {
      return meta.useSandbox;
    }
    return (
      this.config.get<boolean>('integrations.quickbooks.useSandbox') !== false
    );
  }

  private apiBaseUrl(useSandbox: boolean): string {
    return useSandbox
      ? 'https://sandbox-quickbooks.api.intuit.com'
      : 'https://quickbooks.api.intuit.com';
  }

  async syncFull(
    clientId: string,
  ): Promise<{ resourceTypes: string[]; totalUpserts: number }> {
    const conn = await this.qbRepo.findConnection(clientId);
    if (!conn?.externalOrgId) {
      throw new Error('QuickBooks connection or realm id missing');
    }
    const access = await this.tokens.ensureQuickbooksAccessToken(conn);
    const realmId = conn.externalOrgId;
    const base = this.apiBaseUrl(this.resolveUseSandbox(conn));
    const resourceTypes: string[] = [];
    let totalUpserts = 0;

    const companyN = await this.syncCompanyInfo(
      clientId,
      base,
      realmId,
      access,
    );
    totalUpserts += companyN;
    resourceTypes.push('CompanyInfo');

    const customerN = await this.syncQueryPaged(
      clientId,
      base,
      realmId,
      access,
      'Customer',
      'Customer',
    );
    totalUpserts += customerN;
    resourceTypes.push('Customer');

    const invoiceN = await this.syncQueryPaged(
      clientId,
      base,
      realmId,
      access,
      'Invoice',
      'Invoice',
    );
    totalUpserts += invoiceN;
    resourceTypes.push('Invoice');

    this.logger.log({
      msg: 'quickbooks_sync_full_done',
      clientId,
      totalUpserts,
      resourceTypes,
    });
    return { resourceTypes, totalUpserts };
  }

  private async syncCompanyInfo(
    clientId: string,
    base: string,
    realmId: string,
    access: string,
  ): Promise<number> {
    const url = `${base}/v3/company/${realmId}/companyinfo/${realmId}?minorversion=65`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${access}`,
        Accept: 'application/json',
      },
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
    const json = (await res.json()) as {
      CompanyInfo?: Record<string, unknown>;
    };
    const companyInfo = json.CompanyInfo;
    if (!companyInfo || typeof companyInfo !== 'object') {
      throw new Error('QuickBooks CompanyInfo missing in API response');
    }
    return this.integrations.upsertSyncedRows(
      clientId,
      'QUICKBOOKS',
      'CompanyInfo',
      [{ externalId: realmId, payload: companyInfo as Prisma.InputJsonValue }],
    );
  }

  /**
   * Paginated SQL query against QBO (max 1000 rows per request per Intuit docs).
   */
  private async syncQueryPaged(
    clientId: string,
    base: string,
    realmId: string,
    access: string,
    entityName: QbQueryEntity,
    resourceType: string,
  ): Promise<number> {
    const maxResults = 1000;
    let start = 1;
    let upserts = 0;
    let guard = 0;
    while (guard < 500) {
      guard += 1;
      const query = `select * from ${entityName} startposition ${start} maxresults ${maxResults}`;
      const url = `${base}/v3/company/${realmId}/query?query=${encodeURIComponent(query)}&minorversion=65`;
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${access}`,
          Accept: 'application/json',
        },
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
      const json = (await res.json()) as {
        QueryResponse?: Record<string, unknown>;
      };
      const qr = json.QueryResponse;
      if (!qr || !isRecord(qr)) {
        break;
      }
      const raw = qr[entityName];
      const rows = asArray<Record<string, unknown>>(raw).filter(isRecord);
      if (rows.length === 0) {
        break;
      }
      const batch: Array<{
        externalId: string;
        payload: Prisma.InputJsonValue;
      }> = [];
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
      if (rows.length < maxResults) {
        break;
      }
      start += rows.length;
    }
    return upserts;
  }
}
