import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { XeroClient } from 'xero-node';
import { decryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import { ConfigService } from '@nestjs/config';
import { IntegrationsRepository } from '../integrations.repository';
import { IntegrationTokenService } from '../integration-token.service';
import { XeroCompanyRepository } from './xero-company.repository';
import { XeroOAuthService } from './xero-oauth.service';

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
    opts: { tenantIds?: string[]; fromDate?: string; toDate?: string },
  ) {
    const { tenants, xero } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);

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
      this.computeTopSummary(xero, tenants, from, to),
      this.computeBalanceSheetSummary(xero, tenants),
      this.computeProfitAndLossSummary(xero, tenants, from, to),
      this.computeCounts(xero, tenants),
      this.computeIncomeExpenseTrend(xero, tenants, from, to),
      this.computeRecentInvoices(xero, tenants, 5),
      this.computeRecentBankTransactions(xero, tenants, 5),
      this.computeQuickStats(xero, tenants, from, to),
    ]);

    return {
      tenantsIncluded: tenants.map((t) => ({
        tenantId: t.tenantId,
        tenantName: t.tenantName,
      })),
      window: { from, to },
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

  async getTopSummary(clientId: string, opts: { tenantIds?: string[]; fromDate?: string; toDate?: string }) {
    const { tenants, xero } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    return this.computeTopSummary(xero, tenants, from, to);
  }

  async getBalanceSheetSummary(clientId: string, tenantIds?: string[]) {
    const { tenants, xero } = await this.prepare(clientId, tenantIds);
    return this.computeBalanceSheetSummary(xero, tenants);
  }

  async getProfitAndLossSummary(
    clientId: string,
    opts: { tenantIds?: string[]; fromDate?: string; toDate?: string },
  ) {
    const { tenants, xero } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    return this.computeProfitAndLossSummary(xero, tenants, from, to);
  }

  async getCounts(clientId: string, tenantIds?: string[]) {
    const { tenants, xero } = await this.prepare(clientId, tenantIds);
    return this.computeCounts(xero, tenants);
  }

  async getIncomeExpenseTrend(
    clientId: string,
    opts: { tenantIds?: string[]; fromDate?: string; toDate?: string },
  ) {
    const { tenants, xero } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    return this.computeIncomeExpenseTrend(xero, tenants, from, to);
  }

  async getRecentInvoices(clientId: string, tenantIds?: string[], limit = 10) {
    const { tenants, xero } = await this.prepare(clientId, tenantIds);
    return this.computeRecentInvoices(xero, tenants, limit);
  }

  async getRecentBankTransactions(clientId: string, tenantIds?: string[], limit = 10) {
    const { tenants, xero } = await this.prepare(clientId, tenantIds);
    return this.computeRecentBankTransactions(xero, tenants, limit);
  }

  async getQuickStats(
    clientId: string,
    opts: { tenantIds?: string[]; fromDate?: string; toDate?: string },
  ) {
    const { tenants, xero } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    return this.computeQuickStats(xero, tenants, from, to);
  }

  // ─── Computation helpers ──────────────────────────────────────────────────

  private async computeTopSummary(
    xero: XeroClient,
    tenants: SelectedTenant[],
    from: string,
    to: string,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const [pl, bs] = await Promise.all([
        this.safeReport(() => xero.accountingApi.getReportProfitAndLoss(t.tenantId, from, to)),
        this.safeReport(() => xero.accountingApi.getReportBalanceSheet(t.tenantId)),
      ]);
      const pAndL = this.parsePAndL(pl);
      const balance = this.parseBalanceSheet(bs);
      return {
        cashAndBank: balance.cashAndBank,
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

  private async computeBalanceSheetSummary(xero: XeroClient, tenants: SelectedTenant[]) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const bs = await this.safeReport(() =>
        xero.accountingApi.getReportBalanceSheet(t.tenantId),
      );
      return this.parseBalanceSheet(bs);
    });
    const totalAssets = this.sum(perTenant, (p) => p.totalAssets);
    const totalLiabilities = this.sum(perTenant, (p) => p.totalLiabilities);
    const equity = this.sum(perTenant, (p) => p.equity);
    return { totalAssets, totalLiabilities, equity };
  }

  private async computeProfitAndLossSummary(
    xero: XeroClient,
    tenants: SelectedTenant[],
    from: string,
    to: string,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const pl = await this.safeReport(() =>
        xero.accountingApi.getReportProfitAndLoss(t.tenantId, from, to),
      );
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

  private async computeCounts(xero: XeroClient, tenants: SelectedTenant[]) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const [employees, contacts, arInvoices, apInvoices] = await Promise.all([
        this.safeCall(() =>
          (xero.accountingApi as any).getEmployees?.(t.tenantId),
        ),
        this.safeCall(() =>
          xero.accountingApi.getContacts(
            t.tenantId,
            undefined,
            'IsCustomer==true OR IsSupplier==true',
          ),
        ),
        this.safeCall(() =>
          xero.accountingApi.getInvoices(
            t.tenantId,
            undefined,
            'Type=="ACCREC" AND Status!="PAID" AND Status!="VOIDED" AND Status!="DELETED"',
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            1,
          ),
        ),
        this.safeCall(() =>
          xero.accountingApi.getInvoices(
            t.tenantId,
            undefined,
            'Type=="ACCPAY" AND Status!="PAID" AND Status!="VOIDED" AND Status!="DELETED"',
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            1,
          ),
        ),
      ]);
      return {
        employees: this.body(employees)?.employees?.length ?? 0,
        activeContacts: this.body(contacts)?.contacts?.length ?? 0,
        accountsReceivable: this.sumAmountDue(this.body(arInvoices)?.invoices),
        accountsPayable: this.sumAmountDue(this.body(apInvoices)?.invoices),
      };
    });
    return {
      employees: this.sum(perTenant, (p) => p.employees),
      activeContacts: this.sum(perTenant, (p) => p.activeContacts),
      accountsReceivable: this.sum(perTenant, (p) => p.accountsReceivable),
      accountsPayable: this.sum(perTenant, (p) => p.accountsPayable),
    };
  }

  private async computeIncomeExpenseTrend(
    xero: XeroClient,
    tenants: SelectedTenant[],
    from: string,
    to: string,
  ) {
    // Twelve monthly buckets ending at `to`. P&L is fetched per-month per-tenant.
    const months = this.monthBuckets(from, to);
    const series = await Promise.all(
      months.map(async (m) => {
        const perTenant = await this.eachTenant(tenants, async (t) => {
          const pl = await this.safeReport(() =>
            xero.accountingApi.getReportProfitAndLoss(t.tenantId, m.from, m.to),
          );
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
    xero: XeroClient,
    tenants: SelectedTenant[],
    limit: number,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const r = await this.safeCall(() =>
        xero.accountingApi.getInvoices(
          t.tenantId,
          undefined,
          undefined,
          'UpdatedDateUTC DESC',
          undefined,
          undefined,
          undefined,
          undefined,
          1,
        ),
      );
      const invoices = this.body(r)?.invoices ?? [];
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
    xero: XeroClient,
    tenants: SelectedTenant[],
    limit: number,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const r = await this.safeCall(() =>
        xero.accountingApi.getBankTransactions(
          t.tenantId,
          undefined,
          undefined,
          'UpdatedDateUTC DESC',
          1,
          4,
        ),
      );
      const tx = this.body(r)?.bankTransactions ?? [];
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
    xero: XeroClient,
    tenants: SelectedTenant[],
    from: string,
    to: string,
  ) {
    const perTenant = await this.eachTenant(tenants, async (t) => {
      const [quotes, repeating, payments, bs, pl] = await Promise.all([
        this.safeCall(() =>
          xero.accountingApi.getQuotes(
            t.tenantId,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            'SENT',
          ),
        ),
        this.safeCall(() =>
          (xero.accountingApi as any).getRepeatingInvoices?.(
            t.tenantId,
            undefined,
            'Status=="AUTHORISED"',
          ),
        ),
        this.safeCall(() =>
          xero.accountingApi.getPayments(t.tenantId, undefined, 'Status=="AUTHORISED"'),
        ),
        this.safeReport(() => xero.accountingApi.getReportBalanceSheet(t.tenantId)),
        this.safeReport(() =>
          xero.accountingApi.getReportProfitAndLoss(t.tenantId, from, to),
        ),
      ]);
      const balance = this.parseBalanceSheet(bs);
      const pAndL = this.parsePAndL(pl);
      const quotesList = this.body(quotes)?.quotes ?? [];
      const repeatingList = this.body(repeating)?.repeatingInvoices ?? [];
      const paymentsList = this.body(payments)?.payments ?? [];
      return {
        outstandingQuotesValue: quotesList.reduce(
          (s: number, q: any) => s + Number(q.Total ?? q.total ?? 0),
          0,
        ),
        outstandingQuotesCount: quotesList.length,
        repeatingInvoicesDue: repeatingList.length,
        totalPayments: paymentsList.reduce(
          (s: number, p: any) => s + Number(p.Amount ?? p.amount ?? 0),
          0,
        ),
        currentBalance: balance.cashAndBank,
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

  /** Load the connection, refresh tokens, build a single XeroClient, resolve selected tenants. */
  private async prepare(clientId: string, tenantIds?: string[]) {
    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      IntegrationProvider.XERO,
    );
    if (!conn) throw new BadRequestException('Xero is not connected');

    const access = await this.tokens.ensureXeroAccessToken(conn);
    const encryptionKey = this.config
      .get<string>('integrations.encryptionKey')!
      .trim();
    const refreshPlain = conn.refreshTokenEnc
      ? decryptIntegrationSecret(conn.refreshTokenEnc, encryptionKey)
      : undefined;
    const expiresIn = conn.tokenExpiresAt
      ? Math.max(0, Math.floor((conn.tokenExpiresAt.getTime() - Date.now()) / 1000))
      : 1800;

    const xero = await this.xeroOAuth.buildClient(access, refreshPlain, expiresIn);
    // updateTenants() populates xero.tenants and initialises the SDK's internal
    // tenant context — without it the accounting API throws "Unsupported state".
    await xero.updateTenants();

    const companies = await this.companyRepo.findAllForClient(clientId);
    const available =
      companies.length > 0
        ? companies.map((c) => ({
            tenantId: c.tenantId,
            tenantName: c.tenantName ?? 'Unknown',
          }))
        : [
            {
              tenantId: conn.externalOrgId!,
              tenantName: conn.externalOrgName ?? 'Unknown',
            },
          ];

    const selected = this.filterTenants(available, tenantIds);
    if (selected.length === 0) {
      throw new BadRequestException(
        'No Xero tenants matched the selection. Connect or unignore at least one organisation.',
      );
    }
    return { xero, tenants: selected };
  }

  private filterTenants(
    all: SelectedTenant[],
    requested: string[] | undefined,
  ): SelectedTenant[] {
    if (!requested || requested.length === 0) return all;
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
