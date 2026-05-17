import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { XeroClient } from 'xero-node';
import { decryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import { ConfigService } from '@nestjs/config';
import { IntegrationsRepository } from '../integrations.repository';
import { IntegrationTokenService } from '../integration-token.service';
import { XeroCompanyRepository } from './xero-company.repository';
import { XeroOAuthService } from './xero-oauth.service';
import { XeroSnapshotService } from './xero-snapshot.service';

export type PrimaryStatus = 'ok' | 'no_primary' | 'needs_reauth' | 'disconnected';

interface DashboardContext {
  xero: XeroClient | null;
  tenants: SelectedTenant[];
  primaryStatus: PrimaryStatus;
  cacheOnly: boolean;
}

/**
 * Pure consolidation layer over the Xero Accounting API.
 *
 * Pattern mirrors XeroIntegrationService: connection lookup → token refresh →
 * SDK calls per tenant → in-memory merge.
 *
 * Reports are fetched live (Xero recommends this for dashboard views — sync
 * cadence would otherwise lag the underlying ledger).
 */
@Injectable()
export class XeroDashboardService {
  private readonly logger = new Logger(XeroDashboardService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly tokens: IntegrationTokenService,
    private readonly companyRepo: XeroCompanyRepository,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly snapshot: XeroSnapshotService,
  ) {}

  // ─── Multi-select dropdown ────────────────────────────────────────────────

  /** Source of truth for the multi-select tenant dropdown. */
  async listSelectableTenants(clientId: string) {
    const companies = await this.companyRepo.findAllForClient(clientId);
    return companies.map((c) => ({
      tenantId: c.tenantId,
      tenantName: c.tenantName ?? 'Unknown',
      tenantType: c.tenantType ?? 'ORGANISATION',
      isPrimary: c.isPrimary,
      lastSyncAt: c.lastSyncAt ? c.lastSyncAt.toISOString() : null,
    }));
  }

  // ─── Dashboard (everything in one payload) ────────────────────────────────

  /**
   * Returns a single consolidated dashboard payload across the selected tenants.
   * Sections mirror the Portal360 financial-dashboard UI 1:1.
   */
  async getDashboard(
    clientId: string,
    opts: DashboardOptions,
  ) {
    const { tenants, xero, primaryStatus, cacheOnly } = await this.prepare(
      clientId,
      opts.tenantIds,
    );
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    const force = opts.force === true;

    // All sections run in parallel: every section is itself parallel-per-tenant.
    const [
      summary,
      balanceSheet,
      profitAndLoss,
      counts,
      trend,
      recentInvoices,
      recentBankTx,
      quickStats,
    ] = await Promise.all([
      this.computeTopSummary(clientId, xero, tenants, from, to, force, cacheOnly),
      this.computeBalanceSheetSummary(clientId, xero, tenants, force, cacheOnly),
      this.computeProfitAndLossSummary(clientId, xero, tenants, from, to, force, cacheOnly),
      this.computeCounts(clientId, xero, tenants, force, cacheOnly),
      this.computeIncomeExpenseTrend(clientId, xero, tenants, from, to, force, cacheOnly),
      this.computeRecentInvoices(clientId, xero, tenants, 5, force, cacheOnly),
      this.computeRecentBankTransactions(clientId, xero, tenants, 5, force, cacheOnly),
      this.computeQuickStats(clientId, xero, tenants, from, to, force, cacheOnly),
    ]);

    return {
      tenantsIncluded: tenants.map((t) => ({
        tenantId: t.tenantId,
        tenantName: t.tenantName,
      })),
      window: { from, to },
      primaryStatus,
      cacheOnly,
      summary,
      balanceSheet,
      profitAndLoss,
      counts,
      trend,
      recentInvoices,
      recentBankTx,
      quickStats,
      lastUpdatedAt: new Date().toISOString(),
    };
  }

  // ─── Section endpoints (each link target in the dashboard) ────────────────

  async getTopSummary(clientId: string, opts: DashboardOptions) {
    const { tenants, xero, cacheOnly } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    return this.computeTopSummary(clientId, xero, tenants, from, to, !!opts.force, cacheOnly);
  }

  async getBalanceSheetSummary(clientId: string, tenantIds?: string[], force = false) {
    const { tenants, xero, cacheOnly } = await this.prepare(clientId, tenantIds);
    return this.computeBalanceSheetSummary(clientId, xero, tenants, force, cacheOnly);
  }

  async getProfitAndLossSummary(
    clientId: string,
    opts: DashboardOptions,
  ) {
    const { tenants, xero, cacheOnly } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    return this.computeProfitAndLossSummary(clientId, xero, tenants, from, to, !!opts.force, cacheOnly);
  }

  async getCounts(clientId: string, tenantIds?: string[], force = false) {
    const { tenants, xero, cacheOnly } = await this.prepare(clientId, tenantIds);
    return this.computeCounts(clientId, xero, tenants, force, cacheOnly);
  }

  async getIncomeExpenseTrend(
    clientId: string,
    opts: DashboardOptions,
  ) {
    const { tenants, xero, cacheOnly } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    return this.computeIncomeExpenseTrend(clientId, xero, tenants, from, to, !!opts.force, cacheOnly);
  }

  async getRecentInvoices(clientId: string, tenantIds?: string[], limit = 10, force = false) {
    const { tenants, xero, cacheOnly } = await this.prepare(clientId, tenantIds);
    return this.computeRecentInvoices(clientId, xero, tenants, limit, force, cacheOnly);
  }

  async getRecentBankTransactions(clientId: string, tenantIds?: string[], limit = 10, force = false) {
    const { tenants, xero, cacheOnly } = await this.prepare(clientId, tenantIds);
    return this.computeRecentBankTransactions(clientId, xero, tenants, limit, force, cacheOnly);
  }

  async getQuickStats(
    clientId: string,
    opts: DashboardOptions,
  ) {
    const { tenants, xero, cacheOnly } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    return this.computeQuickStats(clientId, xero, tenants, from, to, !!opts.force, cacheOnly);
  }

  async getHealth(clientId: string): Promise<DashboardHealth> {
    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      IntegrationProvider.XERO,
    );
    const primaryStatus = await this.computePrimaryStatus(clientId, conn);
    const cacheOnly = primaryStatus === 'needs_reauth' || primaryStatus === 'disconnected';

    const all = await this.companyRepo.findAll(clientId);
    const primary = all.find((c) => c.isPrimary);

    return {
      primaryStatus,
      cacheOnly,
      primaryTenantId: primary?.tenantId ?? null,
      primaryTenantName: primary?.tenantName ?? null,
      lastSyncAt: primary?.lastSyncAt ? primary.lastSyncAt.toISOString() : null,
    };
  }

  // ─── Computation helpers ──────────────────────────────────────────────────

  private async computeTopSummary(
    clientId: string,
    xero: XeroClient | null,
    tenants: SelectedTenant[],
    from: string,
    to: string,
    force: boolean,
    cacheOnly: boolean,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const [pl, bs, accounts] = await Promise.all([
        this.cachedPL(clientId, xero, t.tenantId, from, to, force, cacheOnly),
        this.cachedBalanceSheet(clientId, xero, t.tenantId, force, cacheOnly),
        this.cachedAccounts(clientId, xero, t.tenantId, force, cacheOnly),
      ]);
      const bankSum = accounts
        .filter((a) => /BANK/i.test(a?.Type ?? a?.type ?? ''))
        .reduce((s, a) => s + Number(a?.Balance ?? a?.balance ?? 0), 0);
      const balance = this.parseBalanceSheet(bs);
      const pAndL = this.parsePAndL(pl);
      return {
        cashAndBank: bankSum || balance.cashAndBank,
        totalIncome: pAndL.totalIncome,
        totalExpenses: pAndL.totalExpenses,
        netProfit: pAndL.netProfit,
      };
    });
    return {
      cashAndBank: this.sum(perTenant, (p) => p.cashAndBank),
      totalIncome: this.sum(perTenant, (p) => p.totalIncome),
      totalExpenses: this.sum(perTenant, (p) => p.totalExpenses),
      netProfit: this.sum(perTenant, (p) => p.netProfit),
    };
  }

  private async computeBalanceSheetSummary(
    clientId: string,
    xero: XeroClient | null,
    tenants: SelectedTenant[],
    force: boolean,
    cacheOnly: boolean,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const bs = await this.cachedBalanceSheet(clientId, xero, t.tenantId, force, cacheOnly);
      return this.parseBalanceSheet(bs);
    });
    return {
      totalAssets: this.sum(perTenant, (p) => p.totalAssets),
      totalLiabilities: this.sum(perTenant, (p) => p.totalLiabilities),
      equity: this.sum(perTenant, (p) => p.equity),
    };
  }

  private async computeProfitAndLossSummary(
    clientId: string,
    xero: XeroClient | null,
    tenants: SelectedTenant[],
    from: string,
    to: string,
    force: boolean,
    cacheOnly: boolean,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const pl = await this.cachedPL(clientId, xero, t.tenantId, from, to, force, cacheOnly);
      return this.parsePAndL(pl);
    });
    const totalIncome = this.sum(perTenant, (p) => p.totalIncome);
    const totalExpenses = this.sum(perTenant, (p) => p.totalExpenses);
    const grossProfit = this.sum(perTenant, (p) => p.grossProfit);
    const netProfit = this.sum(perTenant, (p) => p.netProfit);
    const profitMarginPct =
      totalIncome > 0 ? Math.round((netProfit / totalIncome) * 100) : 0;
    return { totalIncome, totalExpenses, grossProfit, netProfit, profitMarginPct };
  }

  private async computeCounts(
    clientId: string,
    xero: XeroClient | null,
    tenants: SelectedTenant[],
    force: boolean,
    cacheOnly: boolean,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const [employees, contacts, invoices] = await Promise.all([
        this.cachedEmployees(clientId, xero, t.tenantId, force, cacheOnly),
        this.cachedContacts(clientId, xero, t.tenantId, force, cacheOnly),
        this.cachedInvoices(clientId, xero, t.tenantId, force, cacheOnly),
      ]);
      const activeContacts = contacts.filter(
        (c) =>
          Boolean(c?.IsCustomer ?? c?.isCustomer) ||
          Boolean(c?.IsSupplier ?? c?.isSupplier),
      ).length;
      const openInvoices = invoices.filter((inv) => {
        const status = String(inv?.Status ?? inv?.status ?? '').toUpperCase();
        return status !== 'PAID' && status !== 'VOIDED' && status !== 'DELETED';
      });
      const accountsReceivable = openInvoices
        .filter((inv) => String(inv?.Type ?? inv?.type) === 'ACCREC')
        .reduce((s, inv) => s + Number(inv?.AmountDue ?? inv?.amountDue ?? 0), 0);
      const accountsPayable = openInvoices
        .filter((inv) => String(inv?.Type ?? inv?.type) === 'ACCPAY')
        .reduce((s, inv) => s + Number(inv?.AmountDue ?? inv?.amountDue ?? 0), 0);
      return { employees: employees.length, activeContacts, accountsReceivable, accountsPayable };
    });
    return {
      employees: this.sum(perTenant, (p) => p.employees),
      activeContacts: this.sum(perTenant, (p) => p.activeContacts),
      accountsReceivable: this.sum(perTenant, (p) => p.accountsReceivable),
      accountsPayable: this.sum(perTenant, (p) => p.accountsPayable),
    };
  }

  private async computeIncomeExpenseTrend(
    clientId: string,
    xero: XeroClient | null,
    tenants: SelectedTenant[],
    from: string,
    to: string,
    force: boolean,
    cacheOnly: boolean,
  ) {
    const months = this.monthBuckets(from, to);
    const series = await Promise.all(
      months.map(async (m) => {
        const perTenant = await this.eachTenant(tenants, async (t) => {
          const pl = await this.cachedPL(clientId, xero, t.tenantId, m.from, m.to, force, cacheOnly);
          return this.parsePAndL(pl);
        });
        return {
          label: m.label,
          from: m.from,
          to: m.to,
          income: this.sum(perTenant, (p) => p.totalIncome),
          expenses: this.sum(perTenant, (p) => p.totalExpenses),
          netProfit: this.sum(perTenant, (p) => p.netProfit),
        };
      }),
    );
    return { series };
  }

  private async computeRecentInvoices(
    clientId: string,
    xero: XeroClient | null,
    tenants: SelectedTenant[],
    limit: number,
    force: boolean,
    cacheOnly: boolean,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const invoices = await this.cachedInvoices(clientId, xero, t.tenantId, force, cacheOnly);
      return invoices.map((inv: any) => ({
        tenantId: t.tenantId,
        tenantName: t.tenantName,
        invoiceId: inv.InvoiceID ?? inv.invoiceID,
        invoiceNumber: inv.InvoiceNumber ?? inv.invoiceNumber ?? null,
        type: inv.Type ?? inv.type,
        status: inv.Status ?? inv.status,
        contactName: inv.Contact?.Name ?? inv.contact?.name ?? null,
        date: this.isoDate(inv.Date ?? inv.date),
        dueDate: this.isoDate(inv.DueDate ?? inv.dueDate),
        total: Number(inv.Total ?? inv.total ?? 0),
        amountDue: Number(inv.AmountDue ?? inv.amountDue ?? 0),
        currencyCode: inv.CurrencyCode ?? inv.currencyCode ?? null,
      }));
    });
    return perTenant
      .flat()
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
      .slice(0, limit);
  }

  private async computeRecentBankTransactions(
    clientId: string,
    xero: XeroClient | null,
    tenants: SelectedTenant[],
    limit: number,
    force: boolean,
    cacheOnly: boolean,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const tx = await this.cachedBankTransactions(clientId, xero, t.tenantId, force, cacheOnly);
      return tx.map((b: any) => ({
        tenantId: t.tenantId,
        tenantName: t.tenantName,
        bankTransactionId: b.BankTransactionID ?? b.bankTransactionID,
        type: b.Type ?? b.type,
        reference: b.Reference ?? b.reference ?? null,
        contactName: b.Contact?.Name ?? b.contact?.name ?? null,
        date: this.isoDate(b.Date ?? b.date),
        total: Number(b.Total ?? b.total ?? 0),
        isReconciled: Boolean(b.IsReconciled ?? b.isReconciled),
        bankAccountName: b.BankAccount?.Name ?? b.bankAccount?.name ?? null,
      }));
    });
    return perTenant
      .flat()
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
      .slice(0, limit);
  }

  private async computeQuickStats(
    clientId: string,
    xero: XeroClient | null,
    tenants: SelectedTenant[],
    from: string,
    to: string,
    force: boolean,
    cacheOnly: boolean,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const [quotes, repeating, payments, bs, pl, accounts] = await Promise.all([
        this.cachedQuotes(clientId, xero, t.tenantId, force, cacheOnly),
        this.cachedRepeatingInvoices(clientId, xero, t.tenantId, force, cacheOnly),
        this.cachedPayments(clientId, xero, t.tenantId, force, cacheOnly),
        this.cachedBalanceSheet(clientId, xero, t.tenantId, force, cacheOnly),
        this.cachedPL(clientId, xero, t.tenantId, from, to, force, cacheOnly),
        this.cachedAccounts(clientId, xero, t.tenantId, force, cacheOnly),
      ]);
      const sentQuotes = quotes.filter(
        (q) => String(q?.Status ?? q?.status ?? '').toUpperCase() === 'SENT',
      );
      const activeRepeating = repeating.filter(
        (r) => String(r?.Status ?? r?.status ?? '').toUpperCase() === 'AUTHORISED',
      );
      const authorisedPayments = payments.filter(
        (p) => String(p?.Status ?? p?.status ?? '').toUpperCase() === 'AUTHORISED',
      );
      const balance = this.parseBalanceSheet(bs);
      const pAndL = this.parsePAndL(pl);
      const bankSum = accounts
        .filter((a) => /BANK/i.test(a?.Type ?? a?.type ?? ''))
        .reduce((s, a) => s + Number(a?.Balance ?? a?.balance ?? 0), 0);
      return {
        outstandingQuotesValue: sentQuotes.reduce(
          (s, q) => s + Number(q?.Total ?? q?.total ?? 0),
          0,
        ),
        outstandingQuotesCount: sentQuotes.length,
        repeatingInvoicesDue: activeRepeating.length,
        totalPayments: authorisedPayments.reduce(
          (s, p) => s + Number(p?.Amount ?? p?.amount ?? 0),
          0,
        ),
        currentBalance: bankSum || balance.cashAndBank,
        netCashFlow: pAndL.totalIncome - pAndL.totalExpenses,
      };
    });
    return {
      outstandingQuotesValue: this.sum(perTenant, (p) => p.outstandingQuotesValue),
      outstandingQuotesCount: this.sum(perTenant, (p) => p.outstandingQuotesCount),
      repeatingInvoicesDue: this.sum(perTenant, (p) => p.repeatingInvoicesDue),
      totalPayments: this.sum(perTenant, (p) => p.totalPayments),
      currentBalance: this.sum(perTenant, (p) => p.currentBalance),
      netCashFlow: this.sum(perTenant, (p) => p.netCashFlow),
    };
  }

  private async cachedInvoices(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any[]> {
    const { items } = await this.snapshot.fetchList({
      clientId,
      tenantId,
      resource: 'Invoices',
      force,
      cacheOnly,
      extract: (inv) => ({
        externalId: String(inv?.InvoiceID ?? inv?.invoiceID ?? ''),
        updatedDateUTC: this.toDate(inv?.UpdatedDateUTC ?? inv?.updatedDateUTC),
        recordDate: this.toDate(inv?.Date ?? inv?.date),
        status: String(inv?.Status ?? inv?.status ?? '') || null,
      }),
      fetcher: (ifModifiedSince) =>
        this.pageAll(async (page) => {
          const r = await xero!.accountingApi.getInvoices(
            tenantId,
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
    return items;
  }

  private async cachedBankTransactions(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any[]> {
    const { items } = await this.snapshot.fetchList({
      clientId,
      tenantId,
      resource: 'BankTransactions',
      force,
      cacheOnly,
      extract: (b) => ({
        externalId: String(b?.BankTransactionID ?? b?.bankTransactionID ?? ''),
        updatedDateUTC: this.toDate(b?.UpdatedDateUTC ?? b?.updatedDateUTC),
        recordDate: this.toDate(b?.Date ?? b?.date),
        status: String(b?.Status ?? b?.status ?? '') || null,
      }),
      fetcher: (ifModifiedSince) =>
        this.pageAll(async (page) => {
          const r = await xero!.accountingApi.getBankTransactions(
            tenantId,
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
    return items;
  }

  private async cachedContacts(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any[]> {
    const { items } = await this.snapshot.fetchList({
      clientId,
      tenantId,
      resource: 'Contacts',
      force,
      cacheOnly,
      extract: (c) => ({
        externalId: String(c?.ContactID ?? c?.contactID ?? ''),
        updatedDateUTC: this.toDate(c?.UpdatedDateUTC ?? c?.updatedDateUTC),
        recordDate: this.toDate(c?.UpdatedDateUTC ?? c?.updatedDateUTC),
        status: String(c?.ContactStatus ?? c?.contactStatus ?? '') || null,
      }),
      fetcher: (ifModifiedSince) =>
        this.pageAll(async (page) => {
          const r = await xero!.accountingApi.getContacts(
            tenantId,
            ifModifiedSince,
            undefined,
            'UpdatedDateUTC ASC',
            undefined,
            page,
            undefined,
            undefined,
            undefined,
            100,
          );
          return (r as any)?.body?.contacts ?? [];
        }),
    });
    return items;
  }

  private async cachedQuotes(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any[]> {
    const { items } = await this.snapshot.fetchList({
      clientId,
      tenantId,
      resource: 'Quotes',
      force,
      cacheOnly,
      extract: (q) => ({
        externalId: String(q?.QuoteID ?? q?.quoteID ?? ''),
        updatedDateUTC: this.toDate(q?.UpdatedDateUTC ?? q?.updatedDateUTC),
        recordDate: this.toDate(q?.Date ?? q?.date),
        status: String(q?.Status ?? q?.status ?? '') || null,
      }),
      fetcher: (ifModifiedSince) =>
        this.pageAll(async (page) => {
          const r = await xero!.accountingApi.getQuotes(
            tenantId,
            ifModifiedSince,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            page,
          );
          return (r as any)?.body?.quotes ?? [];
        }),
    });
    return items;
  }

  private async cachedPayments(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any[]> {
    const { items } = await this.snapshot.fetchList({
      clientId,
      tenantId,
      resource: 'Payments',
      force,
      cacheOnly,
      extract: (p) => ({
        externalId: String(p?.PaymentID ?? p?.paymentID ?? ''),
        updatedDateUTC: this.toDate(p?.UpdatedDateUTC ?? p?.updatedDateUTC),
        recordDate: this.toDate(p?.Date ?? p?.date),
        status: String(p?.Status ?? p?.status ?? '') || null,
      }),
      fetcher: (ifModifiedSince) =>
        this.pageAll(async (page) => {
          const r = await xero!.accountingApi.getPayments(
            tenantId,
            ifModifiedSince,
            undefined,
            undefined,
            page,
            100,
          );
          return (r as any)?.body?.payments ?? [];
        }),
    });
    return items;
  }

  private async cachedAccounts(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any[]> {
    const { items } = await this.snapshot.fetchList({
      clientId,
      tenantId,
      resource: 'Accounts',
      force,
      cacheOnly,
      extract: (a) => ({
        externalId: String(a?.AccountID ?? a?.accountID ?? ''),
        updatedDateUTC: this.toDate(a?.UpdatedDateUTC ?? a?.updatedDateUTC),
        recordDate: this.toDate(a?.UpdatedDateUTC ?? a?.updatedDateUTC),
        status: String(a?.Status ?? a?.status ?? '') || null,
      }),
      fetcher: async (ifModifiedSince) => {
        const r = await xero!.accountingApi.getAccounts(tenantId, ifModifiedSince);
        return (r as any)?.body?.accounts ?? [];
      },
    });
    return items;
  }

  private async cachedEmployees(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any[]> {
    const { items } = await this.snapshot.fetchList({
      clientId,
      tenantId,
      resource: 'Employees',
      force,
      cacheOnly,
      extract: (e) => ({
        externalId: String(e?.EmployeeID ?? e?.employeeID ?? ''),
        updatedDateUTC: this.toDate(e?.UpdatedDateUTC ?? e?.updatedDateUTC),
        recordDate: this.toDate(e?.UpdatedDateUTC ?? e?.updatedDateUTC),
        status: String(e?.Status ?? e?.status ?? '') || null,
      }),
      fetcher: async (ifModifiedSince) => {
        const fn = (xero!.accountingApi as any).getEmployees;
        if (typeof fn !== 'function') return [];
        const r = await fn.call(xero!.accountingApi, tenantId, ifModifiedSince);
        return (r as any)?.body?.employees ?? [];
      },
    });
    return items;
  }

  private async cachedRepeatingInvoices(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any[]> {
    const { items } = await this.snapshot.fetchList({
      clientId,
      tenantId,
      resource: 'RepeatingInvoices',
      force,
      cacheOnly,
      extract: (r) => ({
        externalId: String(r?.RepeatingInvoiceID ?? r?.repeatingInvoiceID ?? ''),
        updatedDateUTC: this.toDate(r?.UpdatedDateUTC ?? r?.updatedDateUTC),
        recordDate: this.toDate(r?.UpdatedDateUTC ?? r?.updatedDateUTC),
        status: String(r?.Status ?? r?.status ?? '') || null,
      }),
      fetcher: async (ifModifiedSince) => {
        const fn = (xero!.accountingApi as any).getRepeatingInvoices;
        if (typeof fn !== 'function') return [];
        const out = await fn.call(xero!.accountingApi, tenantId, ifModifiedSince);
        return (out as any)?.body?.repeatingInvoices ?? [];
      },
    });
    return items;
  }

  private async cachedBalanceSheet(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any | null> {
    const { payload } = await this.snapshot.fetchReport({
      clientId,
      tenantId,
      resource: 'Reports/BalanceSheet',
      cacheKey: 'today',
      force,
      cacheOnly,
      fetcher: () => xero!.accountingApi.getReportBalanceSheet(tenantId),
    });
    return payload;
  }

  private async cachedPL(
    clientId: string,
    xero: XeroClient | null,
    tenantId: string,
    from: string,
    to: string,
    force: boolean,
    cacheOnly: boolean,
  ): Promise<any | null> {
    const { payload } = await this.snapshot.fetchReport({
      clientId,
      tenantId,
      resource: 'Reports/ProfitAndLoss',
      cacheKey: `${from}..${to}`,
      force,
      cacheOnly,
      fetcher: () => xero!.accountingApi.getReportProfitAndLoss(tenantId, from, to),
    });
    return payload;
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

  private toDate(v: unknown): Date | null {
    const iso = this.isoDate(v);
    return iso ? new Date(iso) : null;
  }

  // ─── Parsing Xero report payloads ─────────────────────────────────────────

  private parsePAndL(report: any): {
    totalIncome: number;
    totalExpenses: number;
    grossProfit: number;
    netProfit: number;
  } {
    const rpt = this.firstReport(report);
    if (!rpt) return { totalIncome: 0, totalExpenses: 0, grossProfit: 0, netProfit: 0 };
    return {
      totalIncome: this.findRowAmount(rpt, ['Total Income', 'Total Revenue']),
      totalExpenses: this.findRowAmount(rpt, [
        'Total Operating Expenses',
        'Total Expenses',
      ]),
      grossProfit: this.findRowAmount(rpt, ['Gross Profit']),
      netProfit: this.findRowAmount(rpt, [
        'Net Profit',
        'Net Profit (Loss)',
        'Net Profit for Period',
      ]),
    };
  }

  private parseBalanceSheet(report: any): {
    totalAssets: number;
    totalLiabilities: number;
    equity: number;
    cashAndBank: number;
  } {
    const rpt = this.firstReport(report);
    if (!rpt) return { totalAssets: 0, totalLiabilities: 0, equity: 0, cashAndBank: 0 };
    return {
      totalAssets: this.findRowAmount(rpt, ['Total Assets']),
      totalLiabilities: this.findRowAmount(rpt, ['Total Liabilities']),
      equity: this.findRowAmount(rpt, ['Total Equity', 'Net Assets']),
      cashAndBank: this.findRowAmount(rpt, [
        'Total Bank',
        'Total Cash at Bank',
        'Bank Accounts',
      ]),
    };
  }

  private firstReport(report: any): any | null {
    const body = report?.body ?? report;
    return body?.reports?.[0] ?? body?.Reports?.[0] ?? null;
  }

  /**
   * Xero reports are nested row trees. We walk every row recursively, match the
   * row title case-insensitively against the supplied candidates, then pull the
   * **last** numeric cell (Xero conventionally places "Total" in the last column).
   */
  private findRowAmount(report: any, candidates: string[]): number {
    const wanted = candidates.map((c) => c.toLowerCase());
    const visit = (rows: any[] | undefined): number | null => {
      if (!rows) return null;
      for (const row of rows) {
        const cells = row.cells ?? row.Cells ?? [];
        const title = String(cells[0]?.value ?? cells[0]?.Value ?? '').toLowerCase();
        if (wanted.includes(title)) {
          for (let i = cells.length - 1; i >= 1; i--) {
            const v = cells[i]?.value ?? cells[i]?.Value;
            const n = Number(v);
            if (Number.isFinite(n)) return n;
          }
        }
        const nested = visit(row.rows ?? row.Rows);
        if (nested != null) return nested;
      }
      return null;
    };
    return visit(report?.rows ?? report?.Rows) ?? 0;
  }

  // ─── Plumbing: connection + parallel-per-tenant execution ─────────────────

  private async prepare(clientId: string, tenantIds?: string[]): Promise<DashboardContext> {
    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      IntegrationProvider.XERO,
    );

    let primaryStatus = await this.computePrimaryStatus(clientId, conn);
    let cacheOnly = primaryStatus === 'needs_reauth' || primaryStatus === 'disconnected';

    if (!cacheOnly) {
      try {
        const access = await this.tokens.ensureXeroAccessToken(conn!);
        const latest =
          (await this.repo.findConnectionByClientProvider(
            clientId,
            IntegrationProvider.XERO,
          )) ?? conn!;
        const encryptionKey = this.config
          .get<string>('integrations.encryptionKey')!
          .trim();
        const refreshPlain = latest.refreshTokenEnc
          ? decryptIntegrationSecret(latest.refreshTokenEnc, encryptionKey)
          : undefined;
        const expiresIn = latest.tokenExpiresAt
          ? Math.max(
              0,
              Math.floor((latest.tokenExpiresAt.getTime() - Date.now()) / 1000),
            )
          : 1800;

        const xero = await this.xeroOAuth.buildClient(access, refreshPlain, expiresIn);
        await xero.updateTenants();

        const companies = await this.companyRepo.findAllForClient(clientId);
        const primaryTenantId =
          companies.find((c) => c.isPrimary)?.tenantId ?? latest.externalOrgId ?? null;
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

        const selected = this.filterTenants(available, tenantIds, primaryTenantId);
        if (selected.length === 0) {
          throw new BadRequestException(
            'No Xero tenants matched the selection. Connect or unignore at least one organisation.',
          );
        }
        return { xero, tenants: selected, primaryStatus, cacheOnly: false };
      } catch (err) {
        primaryStatus = 'needs_reauth';
        cacheOnly = true;
      }
    }

    const allCached = await this.companyRepo.findCachedTenants(clientId);
    const primaryTenantId =
      allCached.find((t) => t.isPrimary && t.isActive && !t.isIgnored)?.tenantId ??
      null;
    const available = allCached
      .filter((t) => !t.isIgnored)
      .map((t) => ({ tenantId: t.tenantId, tenantName: t.tenantName }));
    const selected = this.filterTenants(available, tenantIds, primaryTenantId);
    if (selected.length === 0) {
      throw new BadRequestException(
        'Xero is not connected and no cached data is available. Reconnect to view dashboard data.',
      );
    }
    return { xero: null, tenants: selected, primaryStatus, cacheOnly: true };
  }

  private async computePrimaryStatus(
    clientId: string,
    conn: { status?: string | null } | null,
  ): Promise<PrimaryStatus> {
    if (!conn) return 'disconnected';
    if (conn.status === 'needs_reauth' || conn.status === 'disconnected') return 'needs_reauth';
    const primary = await this.companyRepo.findAll(clientId).then((rows) =>
      rows.find((r) => r.isPrimary && r.isActive && !r.isIgnored),
    );
    if (!primary) return 'no_primary';
    return 'ok';
  }

  private filterTenants(
    all: SelectedTenant[],
    requested: string[] | undefined,
    primaryTenantId: string | null,
  ): SelectedTenant[] {
    if (!requested || requested.length === 0) {
      if (primaryTenantId) {
        const primary = all.find((t) => t.tenantId === primaryTenantId);
        if (primary) return [primary];
      }
      return all;
    }
    const allowed = new Set(requested);
    return all.filter((t) => allowed.has(t.tenantId));
  }

  /**
   * Fan out across selected tenants in parallel. Any tenant that throws is
   * logged and skipped — the consolidated number remains computable from
   * whichever tenants succeeded.
   */
  private async eachTenant<T>(
    tenants: SelectedTenant[],
    fn: (t: SelectedTenant) => Promise<T>,
  ): Promise<T[]> {
    const settled = await Promise.allSettled(tenants.map((t) => fn(t)));
    const out: T[] = [];
    let failCount = 0;
    settled.forEach((res, idx) => {
      if (res.status === 'fulfilled') {
        out.push(res.value);
      } else {
        failCount++;
        this.logger.warn({
          msg: 'xero_dashboard_tenant_failed',
          tenantId: tenants[idx].tenantId,
          error:
            res.reason instanceof Error ? res.reason.message : String(res.reason),
        });
      }
    });
    if (tenants.length > 0 && failCount / tenants.length > 0.5) {
      this.logger.warn({
        msg: 'xero_dashboard_rate_limited',
        failedTenants: failCount,
        totalTenants: tenants.length,
      });
    }
    return out;
  }

  private async safeReport<T>(fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (err) {
      this.logger.debug({
        msg: 'xero_report_call_failed',
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  private async safeCall<T>(fn: () => Promise<T> | undefined): Promise<T | null> {
    try {
      const out = fn();
      if (!out) return null;
      return await out;
    } catch (err) {
      this.logger.debug({
        msg: 'xero_api_call_failed',
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  private body(res: any): any {
    return res?.body ?? res ?? {};
  }

  // ─── Pure utilities ────────────────────────────────────────────────────────

  private sum<T>(arr: T[], pick: (item: T) => number): number {
    return arr.reduce((s, it) => s + (Number(pick(it)) || 0), 0);
  }

  private sumAmountDue(invoices: any[] | undefined): number {
    if (!invoices) return 0;
    return invoices.reduce(
      (s, inv) => s + Number(inv.AmountDue ?? inv.amountDue ?? 0),
      0,
    );
  }

  private isoDate(d: unknown): string | null {
    if (!d) return null;
    if (typeof d === 'string') {
      // Xero often returns `/Date(1700000000000+0000)/`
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
    // Default: trailing 12 months ending at `to`.
    const fromDate = from
      ? new Date(from)
      : new Date(toDate.getFullYear(), toDate.getMonth() - 11, 1);
    return {
      from: fromDate.toISOString().slice(0, 10),
      to: toDate.toISOString().slice(0, 10),
    };
  }

  private monthBuckets(from: string, to: string) {
    const start = new Date(from);
    const end = new Date(to);
    const buckets: Array<{ label: string; from: string; to: string }> = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    while (cursor <= end) {
      const y = cursor.getFullYear();
      const m = cursor.getMonth();
      const monthStart = new Date(y, m, 1);
      const monthEnd = new Date(y, m + 1, 0);
      buckets.push({
        label: `${monthStart.toLocaleString('en', { month: 'short' })} ${String(y).slice(2)}`,
        from: monthStart.toISOString().slice(0, 10),
        to: monthEnd.toISOString().slice(0, 10),
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return buckets;
  }
}

interface SelectedTenant {
  tenantId: string;
  tenantName: string;
}

interface DashboardOptions {
  tenantIds?: string[];
  fromDate?: string;
  toDate?: string;
  force?: boolean;
}

export interface DashboardHealth {
  primaryStatus: PrimaryStatus;
  cacheOnly: boolean;
  primaryTenantId: string | null;
  primaryTenantName: string | null;
  lastSyncAt: string | null;
}
