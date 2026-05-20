import { Injectable, Logger } from '@nestjs/common';
import { IntegrationsRepository } from '../integrations.repository';
import { MyobCompanyRepository } from './myob-company.repository';
import { MyobRepository } from './myob.repository';

/**
 * MYOB Dashboard service — reads from local synced cache (SyncedExternalRecord).
 * No live MYOB API calls on dashboard load; data is refreshed by the background sync cron.
 */
@Injectable()
export class MyobDashboardService {
  private readonly logger = new Logger(MyobDashboardService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly myobRepo: MyobRepository,
    private readonly companyRepo: MyobCompanyRepository,
  ) {}

  // ─── Company selector ─────────────────────────────────────────────────────

  async listSelectableCompanies(clientId: string) {
    const companies = await this.companyRepo.findAllForClient(clientId);
    return companies.map((c) => ({
      companyFileId: c.companyFileId,
      companyFileName: c.companyFileName ?? 'Unknown Company',
      companyFileUri: c.companyFileUri,
      isPrimary: c.isPrimary,
      lastSyncAt: c.lastSyncAt ? c.lastSyncAt.toISOString() : null,
    }));
  }

  // ─── Health ───────────────────────────────────────────────────────────────

  async getHealth(clientId: string) {
    const conn = await this.myobRepo.findConnection(clientId);
    const primary = (await this.companyRepo.findAllForClient(clientId)).find((c) => c.isPrimary);
    if (!conn) {
      return { status: 'disconnected', primaryCompanyFileId: null, primaryCompanyFileName: null, lastSyncAt: null };
    }
    const reconnectRequired = conn.status === 'needs_reauth';
    return {
      status: reconnectRequired ? 'needs_reauth' : 'connected',
      primaryCompanyFileId: primary?.companyFileId ?? conn.externalOrgId ?? null,
      primaryCompanyFileName: primary?.companyFileName ?? conn.externalOrgName ?? null,
      companyFileUri: primary?.companyFileUri ?? null,
      lastSyncAt: conn.lastSyncAt ? conn.lastSyncAt.toISOString() : null,
    };
  }

  // ─── Full dashboard ───────────────────────────────────────────────────────

  async getDashboard(clientId: string) {
    const [summary, balanceSheet, profitAndLoss, counts, trend, recentInvoices] =
      await Promise.all([
        this.getTopSummary(clientId),
        this.getBalanceSheetSummary(clientId),
        this.getProfitAndLossSummary(clientId),
        this.getCounts(clientId),
        this.getIncomeExpenseTrend(clientId),
        this.getRecentInvoices(clientId, 10),
      ]);

    return {
      lastUpdatedAt: new Date().toISOString(),
      summary,
      balanceSheet,
      profitAndLoss,
      counts,
      trend,
      recentInvoices,
    };
  }

  // ─── Summary ──────────────────────────────────────────────────────────────

  async getTopSummary(clientId: string) {
    const [plDocs, bsDocs, accounts] = await Promise.all([
      this.myobRepo.findSyncedReportData(clientId, 'ProfitAndLossSummary'),
      this.myobRepo.findSyncedReportData(clientId, 'BalanceSheetSummary'),
      this.repo.findSyncedRecordsAll(clientId, 'MYOB', 'Accounts'),
    ]);

    let totalIncome = 0;
    let totalExpenses = 0;
    let netProfit = 0;

    for (const doc of plDocs) {
      const report = (doc.payload ?? {}) as Record<string, unknown>;
      const income = typeof report.TotalIncome === 'number' ? report.TotalIncome : 0;
      const expenses =
        typeof report.TotalExpenses === 'number'
          ? report.TotalExpenses
          : typeof report.TotalCostOfSales === 'number'
            ? report.TotalCostOfSales
            : 0;
      totalIncome += income;
      totalExpenses += expenses;
      netProfit += typeof report.NetProfit === 'number' ? report.NetProfit : income - expenses;
    }

    let cashAndBank = 0;
    for (const doc of bsDocs) {
      const report = (doc.payload ?? {}) as Record<string, unknown>;
      if (typeof report.TotalAssets === 'number') {
        cashAndBank += report.TotalAssets;
      }
    }

    // Fallback: sum BANK type accounts
    if (cashAndBank === 0) {
      for (const r of accounts) {
        const acc = r.payload as Record<string, unknown>;
        const type = String(acc.Type ?? acc.Classification ?? '').toUpperCase();
        if (type === 'BANK' || type === 'ASSET') {
          cashAndBank += Number(acc.CurrentBalance ?? acc.Balance ?? 0);
        }
      }
    }

    return { cashAndBank, totalIncome, totalExpenses, netProfit };
  }

  async getBalanceSheetSummary(clientId: string) {
    const bsDocs = await this.myobRepo.findSyncedReportData(clientId, 'BalanceSheetSummary');
    let totalAssets = 0;
    let totalLiabilities = 0;

    for (const doc of bsDocs) {
      const report = (doc.payload ?? {}) as Record<string, unknown>;
      if (typeof report.TotalAssets === 'number') totalAssets += report.TotalAssets;
      if (typeof report.TotalLiabilities === 'number') totalLiabilities += report.TotalLiabilities;
    }

    return {
      totalAssets,
      totalLiabilities,
      equity: totalAssets - totalLiabilities,
    };
  }

  async getProfitAndLossSummary(clientId: string) {
    const summary = await this.getTopSummary(clientId);
    const { totalIncome, totalExpenses, netProfit } = summary;
    const profitMarginPct =
      totalIncome > 0 ? Math.round((netProfit / totalIncome) * 100) : 0;
    return {
      totalIncome,
      totalExpenses,
      grossProfit: totalIncome - totalExpenses,
      netProfit,
      profitMarginPct,
    };
  }

  async getCounts(clientId: string) {
    const [customers, suppliers, invoices, employees] = await Promise.all([
      this.myobRepo.findSyncedContactsAll(clientId),
      this.myobRepo.findSyncedResourceAll(clientId, 'Suppliers'),
      this.myobRepo.findSyncedResourceAll(clientId, 'Invoices'),
      this.myobRepo.findSyncedResourceAll(clientId, 'Employees'),
    ]);

    let accountsReceivable = 0;
    for (const r of invoices) {
      const inv = r.payload as Record<string, unknown>;
      accountsReceivable += Number(inv.BalanceDueAmount ?? inv.AmountDue ?? 0);
    }

    const bills = await this.myobRepo.findSyncedResourceAll(clientId, 'Bills');
    let accountsPayable = 0;
    for (const r of bills) {
      const bill = r.payload as Record<string, unknown>;
      accountsPayable += Number(bill.BalanceDueAmount ?? bill.AmountDue ?? 0);
    }

    return {
      customers: customers.length,
      suppliers: suppliers.length,
      employees: employees.length,
      activeInvoices: invoices.length,
      accountsReceivable,
      accountsPayable,
    };
  }

  async getIncomeExpenseTrend(clientId: string) {
    const invoices = await this.myobRepo.findSyncedResourceAll(clientId, 'Invoices');
    const bills = await this.myobRepo.findSyncedResourceAll(clientId, 'Bills');

    const buckets: Record<string, { income: number; expenses: number }> = {};

    for (const r of invoices) {
      const inv = r.payload as Record<string, unknown>;
      const date = String(inv.Date ?? inv.InvoiceDate ?? '').substring(0, 7);
      if (!date) continue;
      if (!buckets[date]) buckets[date] = { income: 0, expenses: 0 };
      buckets[date].income += Number(inv.TotalIncTax ?? inv.Total ?? 0);
    }
    for (const r of bills) {
      const bill = r.payload as Record<string, unknown>;
      const date = String(bill.Date ?? bill.BillDate ?? '').substring(0, 7);
      if (!date) continue;
      if (!buckets[date]) buckets[date] = { income: 0, expenses: 0 };
      buckets[date].expenses += Number(bill.TotalIncTax ?? bill.Total ?? 0);
    }

    const series = Object.entries(buckets)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([label, vals]) => ({
        label,
        income: vals.income,
        expenses: vals.expenses,
        netProfit: vals.income - vals.expenses,
      }));

    return { series };
  }

  async getRecentInvoices(clientId: string, limit = 10) {
    const invoices = await this.myobRepo.findSyncedResourceAll(clientId, 'Invoices');
    return invoices
      .map((r) => {
        const inv = r.payload as Record<string, unknown>;
        const customer = (inv.Customer ?? inv.Contact) as Record<string, unknown> | undefined;
        return {
          externalId: r.externalId,
          invoiceNumber: inv.Number ?? null,
          status: inv.Status ?? null,
          customerName: customer?.CompanyName ?? customer?.DisplayID ?? null,
          date: inv.Date ?? null,
          total: Number(inv.TotalIncTax ?? inv.Total ?? 0),
          balanceDue: Number(inv.BalanceDueAmount ?? 0),
        };
      })
      .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
      .slice(0, limit);
  }

  async getRecentTransactions(clientId: string, limit = 10) {
    const [spendMoney, receiveMoney] = await Promise.all([
      this.myobRepo.findSyncedResourceAll(clientId, 'SpendMoneyTxn'),
      this.myobRepo.findSyncedResourceAll(clientId, 'ReceiveMoneyTxn'),
    ]);

    const all = [
      ...spendMoney.map((r) => {
        const t = r.payload as Record<string, unknown>;
        return { type: 'Spend', date: t.Date ?? null, amount: -Number(t.TotalIncTax ?? t.TotalAmount ?? 0), memo: t.Memo ?? null };
      }),
      ...receiveMoney.map((r) => {
        const t = r.payload as Record<string, unknown>;
        return { type: 'Receive', date: t.Date ?? null, amount: Number(t.TotalIncTax ?? t.TotalAmount ?? 0), memo: t.Memo ?? null };
      }),
    ];

    return all
      .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
      .slice(0, limit);
  }
}
