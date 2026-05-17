import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntegrationProvider, Prisma } from '@prisma/client';
import { XeroClient } from 'xero-node';
import { decryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import { IntegrationsRepository } from '../integrations.repository';
import { IntegrationTokenService } from '../integration-token.service';
import { XeroCompanyRepository } from './xero-company.repository';
import { XeroOAuthService } from './xero-oauth.service';
import { XeroSnapshotService } from './xero-snapshot.service';
import type {
  XeroTxKind,
  XeroTxSortDir,
  XeroTxSortField,
} from './dto/xero-tx-report.dto';

/**
 * Consolidated transaction report across multiple Xero files.
 *
 * Two flavours selected by `kind`:
 *   BANK     → BankTransactions (Recent Bank Transactions drill-through)
 *   INVOICES → ACCREC + ACCPAY invoices (Recent Invoices drill-through)
 *
 * Live API calls; per-tenant fan-out with `Promise.allSettled`; in-memory
 * filter/sort/paginate after consolidation (rows from different tenants need
 * to interleave in a single sorted list).
 */
@Injectable()
export class XeroTxReportService {
  private readonly logger = new Logger(XeroTxReportService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly tokens: IntegrationTokenService,
    private readonly companyRepo: XeroCompanyRepository,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly snapshot: XeroSnapshotService,
  ) {}

  // ─── Entry point ──────────────────────────────────────────────────────────

  async getTransactions(
    clientId: string,
    opts: XeroTxReportOptions,
  ): Promise<XeroTxReportResult> {
    const { tenants, xero } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    const kind: XeroTxKind = opts.kind ?? 'BANK';
    const force = opts.force === true;

    await this.refreshCache(clientId, xero, tenants, kind, force);
    const rows = await this.readRowsFromCache(clientId, tenants, kind, from, to, opts);

    const filtered = this.applyFilters(rows, opts);
    const sorted = this.applySort(filtered, opts.sortBy ?? 'date', opts.sortDir ?? 'desc');

    const page = Math.max(1, opts.page ?? 1);
    const pageSize = Math.min(500, Math.max(1, opts.pageSize ?? 50));
    const startIdx = (page - 1) * pageSize;
    const data = sorted.slice(startIdx, startIdx + pageSize);

    return {
      kind,
      tenantsIncluded: tenants.map((t) => ({
        tenantId: t.tenantId,
        tenantName: t.tenantName,
      })),
      window: { from, to },
      filters: {
        type: opts.type ?? null,
        status: opts.status ?? null,
        isReconciled: opts.isReconciled ?? null,
        search: opts.search ?? null,
        amountMin: opts.amountMin ?? null,
        amountMax: opts.amountMax ?? null,
      },
      page,
      pageSize,
      total: sorted.length,
      totalAmount: sorted.reduce((s, r) => s + (r.amount ?? 0), 0),
      data,
      generatedAt: new Date().toISOString(),
    };
  }

  private async refreshCache(
    clientId: string,
    xero: XeroClient,
    tenants: SelectedTenant[],
    kind: XeroTxKind,
    force: boolean,
  ): Promise<void> {
    const refreshOne = async (t: SelectedTenant) => {
      if (kind === 'BANK') {
        await this.snapshot.fetchList({
          clientId,
          tenantId: t.tenantId,
          resource: 'BankTransactions',
          force,
          extract: (b) => ({
            externalId: String(b?.BankTransactionID ?? b?.bankTransactionID ?? ''),
            updatedDateUTC: this.toDateValue(b?.UpdatedDateUTC ?? b?.updatedDateUTC),
            recordDate: this.toDateValue(b?.Date ?? b?.date),
            status: String(b?.Status ?? b?.status ?? '') || null,
          }),
          fetcher: (ifModifiedSince) =>
            this.pageAll(async (page) => {
              const r = await xero.accountingApi.getBankTransactions(
                t.tenantId,
                ifModifiedSince,
                undefined,
                'UpdatedDateUTC ASC',
                page,
                4,
                100,
              );
              return (r as any)?.body?.bankTransactions ?? [];
            }),
        });
      } else {
        await this.snapshot.fetchList({
          clientId,
          tenantId: t.tenantId,
          resource: 'Invoices',
          force,
          extract: (inv) => ({
            externalId: String(inv?.InvoiceID ?? inv?.invoiceID ?? ''),
            updatedDateUTC: this.toDateValue(inv?.UpdatedDateUTC ?? inv?.updatedDateUTC),
            recordDate: this.toDateValue(inv?.Date ?? inv?.date),
            status: String(inv?.Status ?? inv?.status ?? '') || null,
          }),
          fetcher: (ifModifiedSince) =>
            this.pageAll(async (page) => {
              const r = await xero.accountingApi.getInvoices(
                t.tenantId,
                ifModifiedSince,
                undefined,
                'UpdatedDateUTC ASC',
                undefined,
                undefined,
                undefined,
                undefined,
                page,
              );
              return (r as any)?.body?.invoices ?? [];
            }),
        });
      }
    };

    const settled = await Promise.allSettled(tenants.map(refreshOne));
    settled.forEach((res, i) => {
      if (res.status === 'rejected') {
        this.logger.warn({
          msg: `xero_tx_refresh_failed`,
          tenantId: tenants[i].tenantId,
          kind,
          error: res.reason instanceof Error ? res.reason.message : String(res.reason),
        });
      }
    });
  }

  private async readRowsFromCache(
    clientId: string,
    tenants: SelectedTenant[],
    kind: XeroTxKind,
    from: string,
    to: string,
    opts: XeroTxReportOptions,
  ): Promise<XeroTxRow[]> {
    const tenantIds = tenants.map((t) => t.tenantId);
    const tenantNameById = new Map(tenants.map((t) => [t.tenantId, t.tenantName]));
    const resource = kind === 'BANK' ? 'BankTransactions' : 'Invoices';

    const where: any = {
      clientId,
      tenantId: { in: tenantIds },
      resource,
      recordDate: {
        gte: new Date(`${from}T00:00:00.000Z`),
        lte: new Date(`${to}T23:59:59.999Z`),
      },
    };
    if (opts.status) {
      where.status = opts.status.toUpperCase();
    }

    const candidates = await this.snapshot.pageItems({
      clientId,
      tenantId: '_ignored_',
      resource: resource as any,
      where,
      orderBy: { recordDate: 'desc' },
    });

    const rows: XeroTxRow[] = [];
    for (const row of candidates) {
      const tenantName = tenantNameById.get(row.tenantId) ?? row.tenantId;
      const tenant: SelectedTenant = { tenantId: row.tenantId, tenantName };
      rows.push(
        kind === 'BANK' ? this.mapBank(tenant, row.payload) : this.mapInvoice(tenant, row.payload),
      );
    }
    return rows;
  }

  private async pageAll(
    pageFetcher: (page: number) => Promise<any[]>,
  ): Promise<any[]> {
    const all: any[] = [];
    const MAX_PAGES = 100;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const items = await pageFetcher(page);
      if (!Array.isArray(items) || items.length === 0) break;
      all.push(...items);
      if (items.length < 100) break;
    }
    return all;
  }

  private toDateValue(v: unknown): Date | null {
    if (!v) return null;
    if (v instanceof Date) return v;
    if (typeof v === 'string') {
      const m = v.match(/\/Date\((\d+)/);
      if (m) {
        const ms = Number(m[1]);
        return Number.isFinite(ms) ? new Date(ms) : null;
      }
      const d = new Date(v);
      return Number.isFinite(d.getTime()) ? d : null;
    }
    return null;
  }

  // ─── Row mappers (Xero payload → uniform XeroTxRow) ──────────────────────

  private mapBank(t: SelectedTenant, b: any): XeroTxRow {
    const type = String(b.Type ?? b.type ?? '');
    const total = Number(b.Total ?? b.total ?? 0);
    const isSpend = /SPEND/i.test(type);
    return {
      kind: 'BANK',
      tenantId: t.tenantId,
      tenantName: t.tenantName,
      id: String(b.BankTransactionID ?? b.bankTransactionID ?? ''),
      number: null,
      type,
      status: String(b.Status ?? b.status ?? ''),
      contactName: b.Contact?.Name ?? b.contact?.name ?? null,
      reference: b.Reference ?? b.reference ?? null,
      bankAccountName: b.BankAccount?.Name ?? b.bankAccount?.name ?? null,
      date: this.isoDate(b.Date ?? b.date),
      dueDate: null,
      amount: isSpend ? -Math.abs(total) : Math.abs(total),
      amountDue: null,
      currencyCode: b.CurrencyCode ?? b.currencyCode ?? null,
      isReconciled: Boolean(b.IsReconciled ?? b.isReconciled),
    };
  }

  private mapInvoice(t: SelectedTenant, inv: any): XeroTxRow {
    const type = String(inv.Type ?? inv.type ?? '');
    const total = Number(inv.Total ?? inv.total ?? 0);
    // AR invoices are positive cash-in to us; AP is cash-out. Surface that as
    // a signed amount so the column reads the same as bank transactions.
    const signed = type === 'ACCPAY' ? -Math.abs(total) : Math.abs(total);
    return {
      kind: 'INVOICES',
      tenantId: t.tenantId,
      tenantName: t.tenantName,
      id: String(inv.InvoiceID ?? inv.invoiceID ?? ''),
      number: inv.InvoiceNumber ?? inv.invoiceNumber ?? null,
      type,
      status: String(inv.Status ?? inv.status ?? ''),
      contactName: inv.Contact?.Name ?? inv.contact?.name ?? null,
      reference: inv.Reference ?? inv.reference ?? null,
      bankAccountName: null,
      date: this.isoDate(inv.Date ?? inv.date),
      dueDate: this.isoDate(inv.DueDate ?? inv.dueDate),
      amount: signed,
      amountDue: Number(inv.AmountDue ?? inv.amountDue ?? 0),
      currencyCode: inv.CurrencyCode ?? inv.currencyCode ?? null,
      isReconciled: null,
    };
  }

  // ─── Filter / sort / paginate ────────────────────────────────────────────

  private applyFilters(rows: XeroTxRow[], opts: XeroTxReportOptions): XeroTxRow[] {
    const type = opts.type?.trim().toUpperCase();
    const status = opts.status?.trim().toUpperCase();
    const search = opts.search?.trim().toLowerCase();
    const amountMin = opts.amountMin;
    const amountMax = opts.amountMax;
    const isReconciled = opts.isReconciled;

    return rows.filter((r) => {
      if (type && r.type.toUpperCase() !== type) return false;
      if (status && r.status.toUpperCase() !== status) return false;
      if (typeof isReconciled === 'boolean' && r.isReconciled !== isReconciled) {
        return false;
      }
      if (search) {
        const haystack = [
          r.contactName ?? '',
          r.reference ?? '',
          r.number ?? '',
          r.bankAccountName ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      if (typeof amountMin === 'number' && Math.abs(r.amount) < amountMin) return false;
      if (typeof amountMax === 'number' && Math.abs(r.amount) > amountMax) return false;
      return true;
    });
  }

  private applySort(
    rows: XeroTxRow[],
    field: XeroTxSortField,
    dir: XeroTxSortDir,
  ): XeroTxRow[] {
    const mult = dir === 'asc' ? 1 : -1;
    const sorted = [...rows];
    sorted.sort((a, b) => {
      const av = this.sortValue(a, field);
      const bv = this.sortValue(b, field);
      if (av < bv) return -1 * mult;
      if (av > bv) return 1 * mult;
      return 0;
    });
    return sorted;
  }

  private sortValue(row: XeroTxRow, field: XeroTxSortField): string | number {
    switch (field) {
      case 'date':
        return row.date ?? '';
      case 'amount':
        return row.amount;
      case 'contact':
        return (row.contactName ?? '').toLowerCase();
      case 'tenant':
        return row.tenantName.toLowerCase();
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /** Build a Xero `where` clause for a date range. Xero expects `DateTime(...)`. */
  private buildDateWhere(field: string, from: string, to: string): string {
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    return `${field} >= DateTime(${fy},${fm},${fd}) AND ${field} <= DateTime(${ty},${tm},${td})`;
  }

  private isoDate(d: unknown): string | null {
    if (!d) return null;
    if (typeof d === 'string') {
      const m = d.match(/\/Date\((\d+)/);
      if (m) return new Date(Number(m[1])).toISOString();
      const parsed = new Date(d);
      return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
    }
    if (d instanceof Date) return d.toISOString();
    return null;
  }

  private resolveWindow(from?: string, to?: string): { from: string; to: string } {
    const now = new Date();
    const toDate = to ? new Date(to) : now;
    const fromDate = from
      ? new Date(from)
      : new Date(toDate.getTime() - 90 * 24 * 60 * 60 * 1000);
    return {
      from: fromDate.toISOString().slice(0, 10),
      to: toDate.toISOString().slice(0, 10),
    };
  }

  // ─── Connection plumbing (same pattern as the other report services) ─────

  private async prepare(clientId: string, tenantIds?: string[]) {
    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      IntegrationProvider.XERO,
    );
    if (!conn) throw new BadRequestException('Xero is not connected');

    const access = await this.tokens.ensureXeroAccessToken(conn);
    const latest =
      (await this.repo.findConnectionByClientProvider(
        clientId,
        IntegrationProvider.XERO,
      )) ?? conn;
    const encryptionKey = this.config
      .get<string>('integrations.encryptionKey')!
      .trim();
    const refreshPlain = latest.refreshTokenEnc
      ? decryptIntegrationSecret(latest.refreshTokenEnc, encryptionKey)
      : undefined;
    const expiresIn = latest.tokenExpiresAt
      ? Math.max(0, Math.floor((latest.tokenExpiresAt.getTime() - Date.now()) / 1000))
      : 1800;

    const xero = await this.xeroOAuth.buildClient(access, refreshPlain, expiresIn);

    const companies = await this.companyRepo.findAllForClient(clientId);
    const available =
      companies.length > 0
        ? companies.map((c) => ({
            tenantId: c.tenantId,
            tenantName: c.tenantName ?? 'Unknown',
          }))
        : [
            {
              tenantId: latest.externalOrgId!,
              tenantName: latest.externalOrgName ?? 'Unknown',
            },
          ];

    const selected = !tenantIds || tenantIds.length === 0
      ? available
      : available.filter((t) => tenantIds.includes(t.tenantId));

    if (selected.length === 0) {
      throw new BadRequestException(
        'No Xero tenants matched the selection. Connect or unignore at least one organisation.',
      );
    }
    return { xero, tenants: selected };
  }
}

// ─── Types ─────────────────────────────────────────────────────────────────

interface SelectedTenant {
  tenantId: string;
  tenantName: string;
}

export interface XeroTxReportOptions {
  kind?: XeroTxKind;
  tenantIds?: string[];
  fromDate?: string;
  toDate?: string;
  force?: boolean;
  type?: string;
  status?: string;
  isReconciled?: boolean;
  search?: string;
  amountMin?: number;
  amountMax?: number;
  sortBy?: XeroTxSortField;
  sortDir?: XeroTxSortDir;
  page?: number;
  pageSize?: number;
}

export interface XeroTxRow {
  kind: XeroTxKind;
  tenantId: string;
  tenantName: string;
  id: string;
  number: string | null;
  type: string;
  status: string;
  contactName: string | null;
  reference: string | null;
  bankAccountName: string | null;
  date: string | null;
  dueDate: string | null;
  /** Signed: negative for spend / AP, positive for receive / AR. */
  amount: number;
  amountDue: number | null;
  currencyCode: string | null;
  isReconciled: boolean | null;
}

export interface XeroTxReportResult {
  kind: XeroTxKind;
  tenantsIncluded: Array<{ tenantId: string; tenantName: string }>;
  window: { from: string; to: string };
  filters: {
    type: string | null;
    status: string | null;
    isReconciled: boolean | null;
    search: string | null;
    amountMin: number | null;
    amountMax: number | null;
  };
  page: number;
  pageSize: number;
  total: number;
  totalAmount: number;
  data: XeroTxRow[];
  generatedAt: string;
}
