import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntegrationProvider } from '@prisma/client';
import { XeroClient } from 'xero-node';
import { decryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import { IntegrationsRepository } from '../integrations.repository';
import { IntegrationTokenService } from '../integration-token.service';
import { XeroCompanyRepository } from './xero-company.repository';
import { XeroOAuthService } from './xero-oauth.service';
import { XeroSnapshotService } from './xero-snapshot.service';
import type { XeroPLTimeframe } from './dto/xero-pl-report.dto';

/**
 * Consolidated Profit & Loss report across multiple Xero files.
 *
 * For each selected tenant we call `ReportProfitAndLoss` live, parse the
 * Section/Row tree, then merge by section + line-item name. The response is
 * UI-ready and mirrors the layout of Xero's own P&L report.
 */
@Injectable()
export class XeroPLReportService {
  private readonly logger = new Logger(XeroPLReportService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly tokens: IntegrationTokenService,
    private readonly companyRepo: XeroCompanyRepository,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly snapshot: XeroSnapshotService,
  ) {}

  // ─── Public entry point ───────────────────────────────────────────────────

  async getProfitAndLoss(
    clientId: string,
    opts: XeroPLReportOptions,
  ): Promise<ConsolidatedPLReport> {
    const { tenants, xero } = await this.prepare(clientId, opts.tenantIds);
    const { from, to } = this.resolveWindow(opts.fromDate, opts.toDate);
    const periods = opts.periods ?? 0;
    const timeframe = opts.timeframe ?? 'MONTH';

    const perTenantReports = await this.fetchPerTenant(clientId, xero, tenants, {
      from,
      to,
      periods,
      timeframe,
      trackingCategoryID: opts.trackingCategoryID,
      trackingOptionID: opts.trackingOptionID,
      standardLayout: opts.standardLayout,
      paymentsOnly: opts.paymentsOnly,
      force: !!opts.force,
    });

    const columns = this.unionColumns(perTenantReports);
    const sections = this.consolidateSections(perTenantReports, columns);
    const totals = this.computeTotals(sections, columns);

    return {
      tenantsIncluded: tenants.map((t) => ({
        tenantId: t.tenantId,
        tenantName: t.tenantName,
      })),
      window: { from, to },
      basis: opts.paymentsOnly ? 'CASH' : 'ACCRUAL',
      periods,
      timeframe: periods > 0 ? timeframe : null,
      columns,
      sections,
      totals,
      perTenantSummary: perTenantReports.map((r) => ({
        tenantId: r.tenantId,
        tenantName: r.tenantName,
        totals: this.summariseTenantTotals(r, columns),
      })),
      generatedAt: new Date().toISOString(),
    };
  }

  // ─── Per-tenant fetch + parse ─────────────────────────────────────────────

  private async fetchPerTenant(
    clientId: string,
    xero: XeroClient,
    tenants: SelectedTenant[],
    args: XeroPLApiArgs,
  ): Promise<ParsedPLReport[]> {
    const settled = await Promise.allSettled(
      tenants.map((t) => this.fetchAndParseOne(clientId, xero, t, args)),
    );
    const reports: ParsedPLReport[] = [];
    settled.forEach((res, i) => {
      if (res.status === 'fulfilled' && res.value) {
        reports.push(res.value);
      } else if (res.status === 'rejected') {
        this.logger.warn({
          msg: 'xero_pl_tenant_failed',
          tenantId: tenants[i].tenantId,
          error:
            res.reason instanceof Error ? res.reason.message : String(res.reason),
        });
      }
    });
    return reports;
  }

  private async fetchAndParseOne(
    clientId: string,
    xero: XeroClient,
    tenant: SelectedTenant,
    args: XeroPLApiArgs,
  ): Promise<ParsedPLReport | null> {
    const cacheKey = [
      args.from,
      args.to,
      `p${args.periods}`,
      args.timeframe,
      args.trackingCategoryID ?? '-',
      args.trackingOptionID ?? '-',
      args.standardLayout ? 'std' : '-',
      args.paymentsOnly ? 'cash' : 'accrual',
    ].join('|');
    try {
      const { payload } = await this.snapshot.fetchReport({
        clientId,
        tenantId: tenant.tenantId,
        resource: 'Reports/ProfitAndLoss',
        cacheKey,
        force: !!args.force,
        fetcher: () =>
          xero.accountingApi.getReportProfitAndLoss(
            tenant.tenantId,
            args.from,
            args.to,
            args.periods || undefined,
            args.periods ? (args.timeframe as any) : undefined,
            args.trackingCategoryID,
            undefined,
            args.trackingOptionID,
            undefined,
            args.standardLayout,
            args.paymentsOnly,
          ),
      });
      const report = (payload as any)?.body?.reports?.[0] ?? (payload as any)?.body?.Reports?.[0];
      if (!report) return null;
      return this.parseReport(tenant, report);
    } catch (err) {
      this.logger.warn({
        msg: 'xero_pl_fetch_failed',
        tenantId: tenant.tenantId,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  /**
   * Parse Xero's nested Section/Row tree into:
   *   - `columns`: ordered column metadata (one per period column, excluding label col)
   *   - `sections`: ordered section blocks with line items & section total
   */
  private parseReport(tenant: SelectedTenant, report: any): ParsedPLReport {
    const headerCells: any[] = report.rows?.[0]?.cells ?? report.Rows?.[0]?.Cells ?? [];
    const columns: ColumnMeta[] = headerCells.slice(1).map((c, idx) => ({
      index: idx,
      label: String(c?.value ?? c?.Value ?? '').trim(),
    }));

    const sections: ParsedSection[] = [];
    const rootRows = (report.rows ?? report.Rows ?? []) as any[];
    for (const row of rootRows) {
      const rowType = String(row.rowType ?? row.RowType ?? '');

      // Some Xero layouts emit Gross Profit / Net Profit as bare Row/SummaryRow
      // at the root rather than wrapping them in a Section. Treat them as
      // single-line sections so the classifier can promote them to totals.
      if (rowType === 'Row' || rowType === 'SummaryRow') {
        const cells = (row.cells ?? row.Cells ?? []) as any[];
        const title = String(cells[0]?.value ?? cells[0]?.Value ?? '').trim();
        const values = cells.slice(1).map((c) => this.toNumber(c?.value ?? c?.Value));
        const padded = new Array(columns.length).fill(0);
        for (let i = 0; i < columns.length; i++) padded[i] = values[i] ?? 0;
        sections.push({
          title,
          kind: this.classifySection(title),
          lineItems: [],
          total: padded,
        });
        continue;
      }

      if (rowType !== 'Section') continue;
      const title = String(row.title ?? row.Title ?? '').trim();
      const children = (row.rows ?? row.Rows ?? []) as any[];
      const lineItems: ParsedLineItem[] = [];
      const summaryValues: number[] = new Array(columns.length).fill(0);
      let hasExplicitSummary = false;

      for (const child of children) {
        const childType = String(child.rowType ?? child.RowType ?? '');
        const cells = (child.cells ?? child.Cells ?? []) as any[];
        const label = String(cells[0]?.value ?? cells[0]?.Value ?? '').trim();
        const values = cells.slice(1).map((c) => this.toNumber(c?.value ?? c?.Value));

        if (childType === 'SummaryRow') {
          hasExplicitSummary = true;
          for (let i = 0; i < columns.length; i++) {
            summaryValues[i] = values[i] ?? 0;
          }
        } else if (childType === 'Row') {
          const accountId = this.extractAccountId(cells[0]);
          lineItems.push({ label, accountId, values });
        }
      }

      if (!hasExplicitSummary && lineItems.length > 0) {
        for (let i = 0; i < columns.length; i++) {
          summaryValues[i] = lineItems.reduce(
            (sum, li) => sum + (li.values[i] ?? 0),
            0,
          );
        }
      }

      sections.push({
        title,
        kind: this.classifySection(title),
        lineItems,
        total: summaryValues,
      });
    }

    return {
      tenantId: tenant.tenantId,
      tenantName: tenant.tenantName,
      columns,
      sections,
    };
  }

  // ─── Consolidation ────────────────────────────────────────────────────────

  /**
   * Tenants may have different reporting periods if their FY differs. We union
   * column labels in encounter order; mismatched periods simply contribute 0 to
   * a column they don't cover. (Caller can constrain alignment by passing
   * explicit `fromDate`/`toDate`.)
   */
  private unionColumns(reports: ParsedPLReport[]): ColumnMeta[] {
    const seen = new Map<string, ColumnMeta>();
    for (const r of reports) {
      for (const c of r.columns) {
        if (!seen.has(c.label)) {
          seen.set(c.label, { index: seen.size, label: c.label });
        }
      }
    }
    return Array.from(seen.values());
  }

  /**
   * Merge sections across tenants. Section identity = `kind` (preferred) or
   * normalised title. Line items inside a section are keyed by normalised
   * label — this is the consolidation natural key when account UUIDs differ
   * across tenants.
   */
  private consolidateSections(
    reports: ParsedPLReport[],
    columns: ColumnMeta[],
  ): ConsolidatedSection[] {
    // Section order is taken from the first non-empty report.
    const sectionOrder: Array<{ kind: SectionKind; title: string }> = [];
    const seenSections = new Set<string>();
    for (const r of reports) {
      for (const s of r.sections) {
        const key = s.kind !== 'OTHER' ? s.kind : `OTHER:${s.title.toLowerCase()}`;
        if (!seenSections.has(key)) {
          seenSections.add(key);
          sectionOrder.push({ kind: s.kind, title: s.title });
        }
      }
    }

    const result: ConsolidatedSection[] = [];
    for (const { kind, title } of sectionOrder) {
      const lineItemMap = new Map<string, ConsolidatedLineItem>();
      const sectionTotal = new Array(columns.length).fill(0);

      for (const r of reports) {
        const sec = r.sections.find((s) =>
          kind !== 'OTHER' ? s.kind === kind : s.title.toLowerCase() === title.toLowerCase(),
        );
        if (!sec) continue;
        const colMap = this.buildColumnIndexMap(r.columns, columns);

        for (const li of sec.lineItems) {
          const key = li.label.toLowerCase();
          let entry = lineItemMap.get(key);
          if (!entry) {
            entry = {
              label: li.label,
              values: new Array(columns.length).fill(0),
              perTenant: [],
            };
            lineItemMap.set(key, entry);
          }
          entry.perTenant.push({
            tenantId: r.tenantId,
            tenantName: r.tenantName,
            accountId: li.accountId,
            values: this.realignValues(li.values, colMap, columns.length),
          });
          for (let i = 0; i < li.values.length; i++) {
            const target = colMap[i];
            if (target >= 0) entry.values[target] += li.values[i] ?? 0;
          }
        }

        // Add the tenant's section total into the consolidated section total.
        for (let i = 0; i < sec.total.length; i++) {
          const target = colMap[i];
          if (target >= 0) sectionTotal[target] += sec.total[i] ?? 0;
        }
      }

      result.push({
        kind,
        title,
        lineItems: Array.from(lineItemMap.values()).sort((a, b) =>
          a.label.localeCompare(b.label),
        ),
        total: sectionTotal,
      });
    }

    return result;
  }

  /** Pull the canonical headline totals into one easy-to-render block. */
  private computeTotals(sections: ConsolidatedSection[], columns: ColumnMeta[]): PLTotals {
    const zero = () => new Array(columns.length).fill(0);
    const totals: PLTotals = {
      income: zero(),
      costOfSales: zero(),
      grossProfit: zero(),
      operatingExpenses: zero(),
      netProfit: zero(),
    };
    for (const s of sections) {
      switch (s.kind) {
        case 'INCOME':
          totals.income = s.total;
          break;
        case 'COST_OF_SALES':
          totals.costOfSales = s.total;
          break;
        case 'GROSS_PROFIT':
          totals.grossProfit = s.total;
          break;
        case 'OPERATING_EXPENSES':
          totals.operatingExpenses = s.total;
          break;
        case 'NET_PROFIT':
          totals.netProfit = s.total;
          break;
      }
    }
    // Fallback computation if Xero didn't emit dedicated Gross/Net sections.
    for (let i = 0; i < columns.length; i++) {
      if (!totals.grossProfit[i]) totals.grossProfit[i] = (totals.income[i] ?? 0) - (totals.costOfSales[i] ?? 0);
      if (!totals.netProfit[i]) totals.netProfit[i] = (totals.grossProfit[i] ?? 0) - (totals.operatingExpenses[i] ?? 0);
    }
    return totals;
  }

  private summariseTenantTotals(report: ParsedPLReport, columns: ColumnMeta[]): PLTotals {
    const colMap = this.buildColumnIndexMap(report.columns, columns);
    const zero = () => new Array(columns.length).fill(0);
    const out: PLTotals = {
      income: zero(),
      costOfSales: zero(),
      grossProfit: zero(),
      operatingExpenses: zero(),
      netProfit: zero(),
    };
    for (const s of report.sections) {
      const target = this.pickTotalBucket(out, s.kind);
      if (!target) continue;
      for (let i = 0; i < s.total.length; i++) {
        const ti = colMap[i];
        if (ti >= 0) target[ti] += s.total[i] ?? 0;
      }
    }
    return out;
  }

  private pickTotalBucket(out: PLTotals, kind: SectionKind): number[] | null {
    switch (kind) {
      case 'INCOME':
        return out.income;
      case 'COST_OF_SALES':
        return out.costOfSales;
      case 'GROSS_PROFIT':
        return out.grossProfit;
      case 'OPERATING_EXPENSES':
        return out.operatingExpenses;
      case 'NET_PROFIT':
        return out.netProfit;
      default:
        return null;
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /**
   * Xero stores the account UUID in `Cells[0].Attributes[]` with `Id="account"`.
   * Useful for downstream drill-throughs, even though we consolidate by name.
   */
  private extractAccountId(cell: any): string | null {
    const attrs = (cell?.attributes ?? cell?.Attributes ?? []) as any[];
    for (const a of attrs) {
      const id = String(a?.id ?? a?.Id ?? '').toLowerCase();
      if (id === 'account' || id === 'accountid') {
        const v = a?.value ?? a?.Value;
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
    }
    return null;
  }

  /**
   * Classify a section by its title. Section titles are stable enough across
   * Xero region variants ("Less Cost of Sales" vs "Cost of Sales") that prefix
   * matching is the right move.
   */
  private classifySection(title: string): SectionKind {
    const t = title.toLowerCase().replace(/^less\s+/, '').trim();
    if (t === 'income' || t === 'revenue' || t === 'turnover') return 'INCOME';
    if (t.startsWith('cost of sales') || t.startsWith('direct costs')) return 'COST_OF_SALES';
    if (t.startsWith('gross profit')) return 'GROSS_PROFIT';
    if (
      t.startsWith('operating expenses') ||
      t.startsWith('overheads') ||
      t.startsWith('expenses') ||
      t.startsWith('administration')
    )
      return 'OPERATING_EXPENSES';
    if (t.startsWith('net profit') || t.startsWith('net loss') || t.startsWith('profit for the period')) return 'NET_PROFIT';
    return 'OTHER';
  }

  /** Map each tenant column index to the consolidated column index. -1 = no match. */
  private buildColumnIndexMap(tenantCols: ColumnMeta[], consCols: ColumnMeta[]): number[] {
    const lookup = new Map(consCols.map((c) => [c.label, c.index]));
    return tenantCols.map((c) => lookup.get(c.label) ?? -1);
  }

  private realignValues(values: number[], colMap: number[], outLen: number): number[] {
    const out = new Array(outLen).fill(0);
    for (let i = 0; i < values.length; i++) {
      const t = colMap[i];
      if (t >= 0) out[t] = values[i] ?? 0;
    }
    return out;
  }

  private toNumber(v: unknown): number {
    if (v == null || v === '') return 0;
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  // ─── Connection plumbing (mirrors XeroDashboardService.prepare) ───────────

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

  private resolveWindow(from?: string, to?: string): { from: string; to: string } {
    const now = new Date();
    const toDate = to ? new Date(to) : now;
    const fromDate = from
      ? new Date(from)
      : new Date(toDate.getFullYear(), toDate.getMonth() - 11, 1);
    return {
      from: fromDate.toISOString().slice(0, 10),
      to: toDate.toISOString().slice(0, 10),
    };
  }
}

// ─── Types ─────────────────────────────────────────────────────────────────

interface SelectedTenant {
  tenantId: string;
  tenantName: string;
}

export interface XeroPLReportOptions {
  tenantIds?: string[];
  fromDate?: string;
  toDate?: string;
  periods?: number;
  timeframe?: XeroPLTimeframe;
  trackingCategoryID?: string;
  trackingOptionID?: string;
  standardLayout?: boolean;
  paymentsOnly?: boolean;
  force?: boolean;
}

interface XeroPLApiArgs {
  from: string;
  to: string;
  periods: number;
  timeframe: XeroPLTimeframe;
  trackingCategoryID?: string;
  trackingOptionID?: string;
  standardLayout?: boolean;
  paymentsOnly?: boolean;
  force?: boolean;
}

type SectionKind =
  | 'INCOME'
  | 'COST_OF_SALES'
  | 'GROSS_PROFIT'
  | 'OPERATING_EXPENSES'
  | 'NET_PROFIT'
  | 'OTHER';

interface ColumnMeta {
  index: number;
  label: string;
}

interface ParsedLineItem {
  label: string;
  accountId: string | null;
  values: number[];
}

interface ParsedSection {
  title: string;
  kind: SectionKind;
  lineItems: ParsedLineItem[];
  total: number[];
}

interface ParsedPLReport {
  tenantId: string;
  tenantName: string;
  columns: ColumnMeta[];
  sections: ParsedSection[];
}

export interface ConsolidatedLineItem {
  label: string;
  values: number[];
  perTenant: Array<{
    tenantId: string;
    tenantName: string;
    accountId: string | null;
    values: number[];
  }>;
}

export interface ConsolidatedSection {
  kind: SectionKind;
  title: string;
  lineItems: ConsolidatedLineItem[];
  total: number[];
}

export interface PLTotals {
  income: number[];
  costOfSales: number[];
  grossProfit: number[];
  operatingExpenses: number[];
  netProfit: number[];
}

export interface ConsolidatedPLReport {
  tenantsIncluded: Array<{ tenantId: string; tenantName: string }>;
  window: { from: string; to: string };
  basis: 'ACCRUAL' | 'CASH';
  periods: number;
  timeframe: XeroPLTimeframe | null;
  columns: ColumnMeta[];
  sections: ConsolidatedSection[];
  totals: PLTotals;
  perTenantSummary: Array<{
    tenantId: string;
    tenantName: string;
    totals: PLTotals;
  }>;
  generatedAt: string;
}
