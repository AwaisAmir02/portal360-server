import { Injectable, Logger } from '@nestjs/common';
import { IntegrationsRepository } from '../integrations.repository';
import { QuickbooksCompanyRepository } from './quickbooks-company.repository';
import { QuickbooksRepository } from './quickbooks.repository';

/**
 * Dashboard service for QuickBooks — reads from local synced cache (SyncedExternalRecord).
 * No live QB API calls on dashboard load; data is kept fresh by the background sync cron.
 */
@Injectable()
export class QuickbooksDashboardService {
  private readonly logger = new Logger(QuickbooksDashboardService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly qbRepo: QuickbooksRepository,
    private readonly companyRepo: QuickbooksCompanyRepository,
  ) {}

  // ─── Company selector ─────────────────────────────────────────────────────

  async listSelectableCompanies(clientId: string) {
    const companies = await this.companyRepo.findAllForClient(clientId);
    return companies.map((c) => ({
      realmId: c.realmId,
      companyName: c.companyName ?? 'Unknown Company',
      isPrimary: c.isPrimary,
      lastSyncAt: c.lastSyncAt ? c.lastSyncAt.toISOString() : null,
    }));
  }

  // ─── Health / status ──────────────────────────────────────────────────────

  async getHealth(clientId: string) {
    const conn = await this.qbRepo.findConnection(clientId);
    const primary = (await this.companyRepo.findAllForClient(clientId)).find((c) => c.isPrimary);
    if (!conn) {
      return { status: 'disconnected', primaryRealmId: null, primaryCompanyName: null, lastSyncAt: null };
    }
    const reconnectRequired = conn.status === 'needs_reauth';
    return {
      status: reconnectRequired ? 'needs_reauth' : 'connected',
      primaryRealmId: primary?.realmId ?? conn.externalOrgId ?? null,
      primaryCompanyName: primary?.companyName ?? conn.externalOrgName ?? null,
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
    const [invoices, expenses, accounts] = await Promise.all([
      this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Invoice'),
      this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Bill'),
      this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Account'),
    ]);

    let totalIncome = 0;
    let totalExpenses = 0;
    for (const r of invoices) {
      const inv = r.payload as Record<string, unknown>;
      const status = String(inv.Balance !== undefined ? 'OPEN' : '');
      totalIncome += Number(inv.TotalAmt ?? inv.Amount ?? 0);
    }
    for (const r of expenses) {
      const bill = r.payload as Record<string, unknown>;
      totalExpenses += Number(bill.TotalAmt ?? bill.Amount ?? 0);
    }

    let cashAndBank = 0;
    for (const r of accounts) {
      const acc = r.payload as Record<string, unknown>;
      if (String(acc.AccountType ?? '').toUpperCase() === 'BANK') {
        cashAndBank += Number(acc.CurrentBalance ?? 0);
      }
    }

    const netProfit = totalIncome - totalExpenses;

    return { cashAndBank, totalIncome, totalExpenses, netProfit };
  }

  async getBalanceSheetSummary(clientId: string) {
    const accounts = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Account');
    let totalAssets = 0;
    let totalLiabilities = 0;

    for (const r of accounts) {
      const acc = r.payload as Record<string, unknown>;
      const classification = String(acc.Classification ?? '').toUpperCase();
      if (classification === 'ASSET') {
        totalAssets += Number(acc.CurrentBalance ?? 0);
      } else if (classification === 'LIABILITY') {
        totalLiabilities += Number(acc.CurrentBalance ?? 0);
      }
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
    const [customers, vendors, invoices, employees] = await Promise.all([
      this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Customer'),
      this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Vendor'),
      this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Invoice'),
      this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Employee'),
    ]);

    let accountsReceivable = 0;
    let accountsPayable = 0;

    for (const r of invoices) {
      const inv = r.payload as Record<string, unknown>;
      accountsReceivable += Number(inv.Balance ?? 0);
    }

    const bills = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Bill');
    for (const r of bills) {
      const bill = r.payload as Record<string, unknown>;
      accountsPayable += Number(bill.Balance ?? 0);
    }

    return {
      customers: customers.length,
      vendors: vendors.length,
      employees: employees.length,
      activeInvoices: invoices.length,
      accountsReceivable,
      accountsPayable,
    };
  }

  async getIncomeExpenseTrend(clientId: string) {
    const invoices = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Invoice');
    const bills = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Bill');

    const buckets: Record<string, { income: number; expenses: number }> = {};

    for (const r of invoices) {
      const inv = r.payload as Record<string, unknown>;
      const txnDate = String(inv.TxnDate ?? '');
      const month = txnDate.substring(0, 7);
      if (!month) continue;
      if (!buckets[month]) buckets[month] = { income: 0, expenses: 0 };
      buckets[month].income += Number(inv.TotalAmt ?? 0);
    }
    for (const r of bills) {
      const bill = r.payload as Record<string, unknown>;
      const txnDate = String(bill.TxnDate ?? '');
      const month = txnDate.substring(0, 7);
      if (!month) continue;
      if (!buckets[month]) buckets[month] = { income: 0, expenses: 0 };
      buckets[month].expenses += Number(bill.TotalAmt ?? 0);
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
    const invoices = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Invoice');
    return invoices
      .map((r) => {
        const inv = r.payload as Record<string, unknown>;
        return {
          externalId: r.externalId,
          docNumber: inv.DocNumber ?? null,
          status: inv.Balance !== undefined && Number(inv.Balance) === 0 ? 'PAID' : 'OPEN',
          customerName: (inv.CustomerRef as Record<string, unknown> | undefined)?.name ?? null,
          txnDate: inv.TxnDate ?? null,
          dueDate: inv.DueDate ?? null,
          totalAmt: Number(inv.TotalAmt ?? 0),
          balance: Number(inv.Balance ?? 0),
        };
      })
      .sort((a, b) => String(b.txnDate ?? '').localeCompare(String(a.txnDate ?? '')))
      .slice(0, limit);
  }

  async getRecentPayments(clientId: string, limit = 10) {
    const payments = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Payment');
    return payments
      .map((r) => {
        const p = r.payload as Record<string, unknown>;
        return {
          externalId: r.externalId,
          txnDate: p.TxnDate ?? null,
          customerName: (p.CustomerRef as Record<string, unknown> | undefined)?.name ?? null,
          totalAmt: Number(p.TotalAmt ?? 0),
        };
      })
      .sort((a, b) => String(b.txnDate ?? '').localeCompare(String(a.txnDate ?? '')))
      .slice(0, limit);
  }
}
