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
import type { XeroBSTimeframe } from './dto/xero-bs-report.dto';

/**
 * Consolidated Balance Sheet report across multiple Xero files.
 *
 * Same fan-out-and-merge pattern as the P&L service, with these differences:
 *   - Single point-in-time `date` (no fromDate/toDate)
 *   - Recursive section walk: Xero nests Bank / Current / Fixed under Assets,
 *     Current / Non-current under Liabilities, etc.
 *   - Headline classifier rolls inner sections up to Assets / Liabilities /
 *     Equity / Net Assets.
 *   - Period comparison walks BACKWARDS from `date`.
 */
@Injectable()
export class XeroBSReportService {
  private readonly logger = new Logger(XeroBSReportService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly tokens: IntegrationTokenService,
    private readonly companyRepo: XeroCompanyRepository,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly snapshot: XeroSnapshotService,
  ) {}

  // ─── Public entry point ───────────────────────────────────────────────────

  async getBalanceSheet(
    clientId: string,
    opts: XeroBSReportOptions,
  ): Promise<ConsolidatedBSReport> {
    const { tenants, xero } = await this.prepare(clientId, opts.tenantIds);
    const date = this.resolveDate(opts.date);
    const periods = opts.periods ?? 0;
    const timeframe = opts.timeframe ?? 'MONTH';

    const perTenantReports = await this.fetchPerTenant(clientId, xero, tenants, {
      date,
      periods,
      timeframe,
      trackingOptionID1: opts.trackingOptionID1,
      trackingOptionID2: opts.trackingOptionID2,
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
      asOfDate: date,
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
    args: XeroBSApiArgs,
  ): Promise<ParsedBSReport[]> {
    const settled = await Promise.allSettled(
      tenants.map((t) => this.fetchAndParseOne(clientId, xero, t, args)),
    );
    const reports: ParsedBSReport[] = [];
    settled.forEach((res, i) => {
      if (res.status === 'fulfilled' && res.value) {
        reports.push(res.value);
      } else if (res.status === 'rejected') {
        this.logger.warn({
          msg: 'xero_bs_tenant_failed',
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
    args: XeroBSApiArgs,
  ): Promise<ParsedBSReport | null> {
    const cacheKey = [
      args.date,
      `p${args.periods}`,
      args.timeframe,
      args.trackingOptionID1 ?? '-',
      args.trackingOptionID2 ?? '-',
      args.standardLayout ? 'std' : '-',
      args.paymentsOnly ? 'cash' : 'accrual',
    ].join('|');
    try {
      const { payload } = await this.snapshot.fetchReport({
        clientId,
        tenantId: tenant.tenantId,
        resource: 'Reports/BalanceSheet',
        cacheKey,
        force: !!args.force,
        fetcher: () =>
          xero.accountingApi.getReportBalanceSheet(
            tenant.tenantId,
            args.date,
            args.periods || undefined,
            args.periods ? (args.timeframe as any) : undefined,
            args.trackingOptionID1,
            args.trackingOptionID2,
            args.standardLayout,
            args.paymentsOnly,
          ),
      });
      const report = (payload as any)?.body?.reports?.[0] ?? (payload as any)?.body?.Reports?.[0];
      if (!report) return null;
      return this.parseReport(tenant, report);
    } catch (err) {
      this.logger.warn({
        msg: 'xero_bs_fetch_failed',
        tenantId: tenant.tenantId,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  /**
   * Parse Xero's nested Section tree into a flattened section list.
   *
   * Xero's BS layout is two levels deep — outer Assets/Liabilities/Equity, inner
   * sub-sections (Bank, Current Assets, etc.). We walk recursively and emit one
   * `ParsedSection` per **inner** section, tagged with the outer parent and a
   * classifier that drives consolidation. Inner sections are where the line
   * items live; outer sections only carry their summary roll-up.
   */
  private parseReport(tenant: SelectedTenant, report: any): ParsedBSReport {
    const headerCells: any[] = report.rows?.[0]?.cells ?? report.Rows?.[0]?.Cells ?? [];
    const columns: ColumnMeta[] = headerCells.slice(1).map((c, idx) => ({
      index: idx,
      label: String(c?.value ?? c?.Value ?? '').trim(),
    }));

    const sections: ParsedSection[] = [];
    const rootRows = (report.rows ?? report.Rows ?? []) as any[];

    for (const row of rootRows) {
      const rowType = String(row.rowType ?? row.RowType ?? '');

      // Bare Row/SummaryRow at the root → treat as single-line section (used by
      // Net Assets / Total Equity in some Xero region layouts).
      if (rowType === 'Row' || rowType === 'SummaryRow') {
        sections.push(this.singleLineSection(row, columns, null));
        continue;
      }
      if (rowType !== 'Section') continue;
      this.walkSection(row, columns, null, sections);
    }

    return {
      tenantId: tenant.tenantId,
      tenantName: tenant.tenantName,
      columns,
      sections,
    };
  }

  /**
   * Walk a Section. If it has child sections, recurse with this section as
   * the parent group. Otherwise emit it as a leaf section containing line
   * items.
   */
  private walkSection(
    sectionRow: any,
    columns: ColumnMeta[],
    parentGroup: GroupKind | null,
    out: ParsedSection[],
  ): void {
    const title = String(sectionRow.title ?? sectionRow.Title ?? '').trim();
    const children = (sectionRow.rows ?? sectionRow.Rows ?? []) as any[];

    // Classify this section. If it's an outer group (Assets / Liabilities /
    // Equity), use it as the parent for its inner sections rather than emitting
    // it directly.
    const ownGroup = this.classifyGroup(title);
    const isOuterGroup = ownGroup !== 'OTHER' && children.some(
      (c) => String(c.rowType ?? c.RowType ?? '') === 'Section',
    );

    if (isOuterGroup) {
      for (const child of children) {
        const childType = String(child.rowType ?? child.RowType ?? '');
        if (childType === 'Section') {
          this.walkSection(child, columns, ownGroup, out);
        } else if (childType === 'SummaryRow') {
          // The "Total Assets" / "Total Liabilities" summary row of the outer
          // group — promote it as a roll-up section so totals are computable.
          out.push(this.singleLineSection(child, columns, ownGroup, 'GROUP_TOTAL'));
        }
      }
      return;
    }

    // Leaf section: emit one ParsedSection with its line items.
    const lineItems: ParsedLineItem[] = [];
    const summaryValues = new Array(columns.length).fill(0);
    let hasExplicitSummary = false;

    for (const child of children) {
      const childType = String(child.rowType ?? child.RowType ?? '');
      const cells = (child.cells ?? child.Cells ?? []) as any[];
      const label = String(cells[0]?.value ?? cells[0]?.Value ?? '').trim();
      const values = cells.slice(1).map((c) => this.toNumber(c?.value ?? c?.Value));

      if (childType === 'SummaryRow') {
        hasExplicitSummary = true;
        for (let i = 0; i < columns.length; i++) summaryValues[i] = values[i] ?? 0;
      } else if (childType === 'Row') {
        const accountId = this.extractAccountId(cells[0]);
        lineItems.push({ label, accountId, values });
      } else if (childType === 'Section') {
        // Unusual case: a section nested two levels deep. Recurse so we don't
        // drop data — emit it under the same parentGroup.
        this.walkSection(child, columns, parentGroup, out);
      }
    }

    if (!hasExplicitSummary && lineItems.length > 0) {
      for (let i = 0; i < columns.length; i++) {
        summaryValues[i] = lineItems.reduce((sum, li) => sum + (li.values[i] ?? 0), 0);
      }
    }

    out.push({
      title,
      group: parentGroup,
      subgroup: this.classifySubgroup(title, parentGroup),
      role: 'DETAIL',
      lineItems,
      total: summaryValues,
    });
  }

  private singleLineSection(
    row: any,
    columns: ColumnMeta[],
    parentGroup: GroupKind | null,
    role: SectionRole = 'DETAIL',
  ): ParsedSection {
    const cells = (row.cells ?? row.Cells ?? []) as any[];
    const title = String(cells[0]?.value ?? cells[0]?.Value ?? '').trim();
    const values = cells.slice(1).map((c) => this.toNumber(c?.value ?? c?.Value));
    const padded = new Array(columns.length).fill(0);
    for (let i = 0; i < columns.length; i++) padded[i] = values[i] ?? 0;
    return {
      title,
      group: parentGroup ?? this.classifyGroup(title),
      subgroup: this.classifySubgroup(title, parentGroup),
      role,
      lineItems: [],
      total: padded,
    };
  }

  // ─── Consolidation ────────────────────────────────────────────────────────

  private unionColumns(reports: ParsedBSReport[]): ColumnMeta[] {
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
   * Merge sections across tenants. Section identity = `subgroup` (when known)
   * or normalised title. Line items inside a section keyed by normalised label.
   *
   * The outer ordering follows Xero's convention: Assets first (Bank → Current
   * → Fixed → Other), then Liabilities (Current → Non-current), then Equity.
   */
  private consolidateSections(
    reports: ParsedBSReport[],
    columns: ColumnMeta[],
  ): ConsolidatedSection[] {
    // Section order taken from the first tenant that has each subgroup/title,
    // then bucketed by group so all Asset sections come before Liability
    // sections, etc.
    const order: SectionKey[] = [];
    const seen = new Set<string>();
    for (const r of reports) {
      for (const s of r.sections) {
        const key = this.sectionKey(s);
        const keyStr = JSON.stringify(key);
        if (!seen.has(keyStr)) {
          seen.add(keyStr);
          order.push(key);
        }
      }
    }
    order.sort((a, b) => this.groupRank(a.group) - this.groupRank(b.group));

    const result: ConsolidatedSection[] = [];
    for (const key of order) {
      const lineItemMap = new Map<string, ConsolidatedLineItem>();
      const sectionTotal = new Array(columns.length).fill(0);
      let title = '';
      let role: SectionRole = 'DETAIL';

      for (const r of reports) {
        const sec = r.sections.find((s) => this.sectionMatches(s, key));
        if (!sec) continue;
        if (!title) title = sec.title;
        if (sec.role === 'GROUP_TOTAL') role = 'GROUP_TOTAL';
        const colMap = this.buildColumnIndexMap(r.columns, columns);

        for (const li of sec.lineItems) {
          const itemKey = li.label.toLowerCase();
          let entry = lineItemMap.get(itemKey);
          if (!entry) {
            entry = {
              label: li.label,
              values: new Array(columns.length).fill(0),
              perTenant: [],
            };
            lineItemMap.set(itemKey, entry);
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

        for (let i = 0; i < sec.total.length; i++) {
          const target = colMap[i];
          if (target >= 0) sectionTotal[target] += sec.total[i] ?? 0;
        }
      }

      result.push({
        group: key.group,
        subgroup: key.subgroup,
        title,
        role,
        lineItems: Array.from(lineItemMap.values()).sort((a, b) =>
          a.label.localeCompare(b.label),
        ),
        total: sectionTotal,
      });
    }

    return result;
  }

  /** Roll up consolidated sections into headline Assets / Liabilities / Equity. */
  private computeTotals(sections: ConsolidatedSection[], columns: ColumnMeta[]): BSTotals {
    const zero = () => new Array(columns.length).fill(0);
    const totals: BSTotals = {
      totalAssets: zero(),
      totalLiabilities: zero(),
      totalEquity: zero(),
      netAssets: zero(),
    };

    // Prefer Xero's own group-total rows when present, else sum the detail
    // sections in each group.
    const detailSums = {
      ASSETS: zero(),
      LIABILITIES: zero(),
      EQUITY: zero(),
    } as Record<GroupKind, number[]>;
    let assetsGroupTotal: number[] | null = null;
    let liabilitiesGroupTotal: number[] | null = null;
    let equityGroupTotal: number[] | null = null;
    let netAssetsRow: number[] | null = null;

    for (const s of sections) {
      if (s.role === 'GROUP_TOTAL') {
        if (s.group === 'ASSETS') assetsGroupTotal = s.total;
        else if (s.group === 'LIABILITIES') liabilitiesGroupTotal = s.total;
        else if (s.group === 'EQUITY') equityGroupTotal = s.total;
        continue;
      }
      if (s.subgroup === 'NET_ASSETS') {
        netAssetsRow = s.total;
        continue;
      }
      if (s.group === 'ASSETS' || s.group === 'LIABILITIES' || s.group === 'EQUITY') {
        for (let i = 0; i < columns.length; i++) {
          detailSums[s.group][i] += s.total[i] ?? 0;
        }
      }
    }

    totals.totalAssets = assetsGroupTotal ?? detailSums.ASSETS;
    totals.totalLiabilities = liabilitiesGroupTotal ?? detailSums.LIABILITIES;
    totals.totalEquity = equityGroupTotal ?? detailSums.EQUITY;
    if (netAssetsRow) {
      totals.netAssets = netAssetsRow;
    } else {
      for (let i = 0; i < columns.length; i++) {
        totals.netAssets[i] = (totals.totalAssets[i] ?? 0) - (totals.totalLiabilities[i] ?? 0);
      }
    }
    return totals;
  }

  private summariseTenantTotals(report: ParsedBSReport, columns: ColumnMeta[]): BSTotals {
    const colMap = this.buildColumnIndexMap(report.columns, columns);
    const zero = () => new Array(columns.length).fill(0);
    const out: BSTotals = {
      totalAssets: zero(),
      totalLiabilities: zero(),
      totalEquity: zero(),
      netAssets: zero(),
    };
    const detailSums = {
      ASSETS: zero(),
      LIABILITIES: zero(),
      EQUITY: zero(),
    } as Record<GroupKind, number[]>;
    let assetsGroupTotal: number[] | null = null;
    let liabilitiesGroupTotal: number[] | null = null;
    let equityGroupTotal: number[] | null = null;
    let netAssetsRow: number[] | null = null;

    for (const s of report.sections) {
      const realigned = this.realignValues(s.total, colMap, columns.length);
      if (s.role === 'GROUP_TOTAL') {
        if (s.group === 'ASSETS') assetsGroupTotal = realigned;
        else if (s.group === 'LIABILITIES') liabilitiesGroupTotal = realigned;
        else if (s.group === 'EQUITY') equityGroupTotal = realigned;
        continue;
      }
      if (s.subgroup === 'NET_ASSETS') {
        netAssetsRow = realigned;
        continue;
      }
      if (s.group === 'ASSETS' || s.group === 'LIABILITIES' || s.group === 'EQUITY') {
        for (let i = 0; i < columns.length; i++) detailSums[s.group][i] += realigned[i] ?? 0;
      }
    }

    out.totalAssets = assetsGroupTotal ?? detailSums.ASSETS;
    out.totalLiabilities = liabilitiesGroupTotal ?? detailSums.LIABILITIES;
    out.totalEquity = equityGroupTotal ?? detailSums.EQUITY;
    if (netAssetsRow) {
      out.netAssets = netAssetsRow;
    } else {
      for (let i = 0; i < columns.length; i++) {
        out.netAssets[i] = (out.totalAssets[i] ?? 0) - (out.totalLiabilities[i] ?? 0);
      }
    }
    return out;
  }

  // ─── Classification ──────────────────────────────────────────────────────

  /**
   * Outer-group classifier — drives the top-level Asset/Liability/Equity rollup.
   * Conservative prefix matching to handle Xero region variants ("Net Assets"
   * shows up in NZ, "Total Equity" elsewhere).
   */
  private classifyGroup(title: string): GroupKind {
    const t = title.toLowerCase().trim();
    if (t === 'assets' || t === 'total assets') return 'ASSETS';
    if (t === 'liabilities' || t === 'total liabilities') return 'LIABILITIES';
    if (
      t === 'equity' ||
      t === 'total equity' ||
      t === 'net assets' ||
      t === "owner's equity" ||
      t === 'owners equity'
    )
      return 'EQUITY';
    return 'OTHER';
  }

  /**
   * Inner-subgroup classifier — drives consolidation key matching when
   * different tenants name the same sub-section slightly differently
   * (e.g. "Bank" vs "Bank Accounts", "Fixed Assets" vs "Property, Plant & Equipment").
   */
  private classifySubgroup(title: string, parent: GroupKind | null): SubgroupKind {
    const t = title.toLowerCase().trim();
    if (t.startsWith('net assets')) return 'NET_ASSETS';
    if (parent === 'ASSETS' || parent === null) {
      if (t.startsWith('bank')) return 'BANK';
      if (t.startsWith('current asset')) return 'CURRENT_ASSETS';
      if (
        t.startsWith('fixed asset') ||
        t.startsWith('property') ||
        t.startsWith('plant')
      )
        return 'FIXED_ASSETS';
      if (t.startsWith('non-current asset') || t.startsWith('non current asset'))
        return 'NON_CURRENT_ASSETS';
      if (t.startsWith('intangible')) return 'INTANGIBLE_ASSETS';
    }
    if (parent === 'LIABILITIES' || parent === null) {
      if (t.startsWith('current liab')) return 'CURRENT_LIABILITIES';
      if (
        t.startsWith('non-current liab') ||
        t.startsWith('non current liab') ||
        t.startsWith('long term') ||
        t.startsWith('long-term')
      )
        return 'NON_CURRENT_LIABILITIES';
    }
    if (parent === 'EQUITY' || parent === null) {
      if (
        t.startsWith('retained') ||
        t.startsWith('current year earnings') ||
        t.startsWith('owner')
      )
        return 'EQUITY_DETAIL';
    }
    return 'OTHER';
  }

  private groupRank(g: GroupKind | null): number {
    switch (g) {
      case 'ASSETS':
        return 1;
      case 'LIABILITIES':
        return 2;
      case 'EQUITY':
        return 3;
      default:
        return 4;
    }
  }

  /** Build the consolidation key for a section — uses subgroup when known, title otherwise. */
  private sectionKey(s: ParsedSection): SectionKey {
    return {
      group: s.group,
      subgroup: s.subgroup,
      titleLower: s.subgroup === 'OTHER' ? s.title.toLowerCase() : null,
      role: s.role,
    };
  }

  private sectionMatches(s: ParsedSection, key: SectionKey): boolean {
    if (s.group !== key.group) return false;
    if (s.role !== key.role) return false;
    if (key.subgroup !== 'OTHER') return s.subgroup === key.subgroup;
    return s.title.toLowerCase() === key.titleLower;
  }

  // ─── Plumbing (mirrors XeroDashboardService.prepare) ──────────────────────

  /**
   * Xero stores account UUID in `Cells[0].Attributes[]` with `Id="account"`.
   * Useful for downstream drill-throughs.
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

  private resolveDate(date?: string): string {
    const d = date ? new Date(date) : new Date();
    return d.toISOString().slice(0, 10);
  }
}

// ─── Types ─────────────────────────────────────────────────────────────────

interface SelectedTenant {
  tenantId: string;
  tenantName: string;
}

export interface XeroBSReportOptions {
  tenantIds?: string[];
  date?: string;
  periods?: number;
  timeframe?: XeroBSTimeframe;
  trackingOptionID1?: string;
  trackingOptionID2?: string;
  standardLayout?: boolean;
  paymentsOnly?: boolean;
  force?: boolean;
}

interface XeroBSApiArgs {
  date: string;
  periods: number;
  timeframe: XeroBSTimeframe;
  trackingOptionID1?: string;
  trackingOptionID2?: string;
  standardLayout?: boolean;
  paymentsOnly?: boolean;
  force?: boolean;
}

type GroupKind = 'ASSETS' | 'LIABILITIES' | 'EQUITY' | 'OTHER';

type SubgroupKind =
  | 'BANK'
  | 'CURRENT_ASSETS'
  | 'FIXED_ASSETS'
  | 'NON_CURRENT_ASSETS'
  | 'INTANGIBLE_ASSETS'
  | 'CURRENT_LIABILITIES'
  | 'NON_CURRENT_LIABILITIES'
  | 'EQUITY_DETAIL'
  | 'NET_ASSETS'
  | 'OTHER';

type SectionRole = 'DETAIL' | 'GROUP_TOTAL';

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
  group: GroupKind | null;
  subgroup: SubgroupKind;
  role: SectionRole;
  lineItems: ParsedLineItem[];
  total: number[];
}

interface ParsedBSReport {
  tenantId: string;
  tenantName: string;
  columns: ColumnMeta[];
  sections: ParsedSection[];
}

interface SectionKey {
  group: GroupKind | null;
  subgroup: SubgroupKind;
  titleLower: string | null;
  role: SectionRole;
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
  group: GroupKind | null;
  subgroup: SubgroupKind;
  title: string;
  role: SectionRole;
  lineItems: ConsolidatedLineItem[];
  total: number[];
}

export interface BSTotals {
  totalAssets: number[];
  totalLiabilities: number[];
  totalEquity: number[];
  netAssets: number[];
}

export interface ConsolidatedBSReport {
  tenantsIncluded: Array<{ tenantId: string; tenantName: string }>;
  asOfDate: string;
  basis: 'ACCRUAL' | 'CASH';
  periods: number;
  timeframe: XeroBSTimeframe | null;
  columns: ColumnMeta[];
  sections: ConsolidatedSection[];
  totals: BSTotals;
  perTenantSummary: Array<{
    tenantId: string;
    tenantName: string;
    totals: BSTotals;
  }>;
  generatedAt: string;
}
