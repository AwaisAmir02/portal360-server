import { Controller, Get, Query, UseFilters } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { XeroDashboardQueryDto } from './dto/xero-dashboard.dto';
import { XeroPLReportQueryDto } from './dto/xero-pl-report.dto';
import { XeroBSReportQueryDto } from './dto/xero-bs-report.dto';
import { XeroTxReportQueryDto } from './dto/xero-tx-report.dto';
import { XeroDashboardService } from './xero-dashboard.service';
import { XeroPLReportService } from './xero-pl-report.service';
import { XeroBSReportService } from './xero-bs-report.service';
import { XeroTxReportService } from './xero-tx-report.service';
import { XeroExceptionFilter } from './filters/xero-exception.filter';

/**
 * Consolidated financial dashboard endpoints.
 *
 * Every endpoint accepts a multi-select `tenantIds` filter. When omitted, the
 * response consolidates across **all** connected, non-ignored Xero
 * organisations for the calling client.
 *
 * Each section endpoint corresponds to a clickable card / chart in the
 * Portal360 financial-dashboard UI.
 */
@ApiTags('Integrations — Xero (Dashboard)')
@Controller('integrations/xero/dashboard')
@UseFilters(XeroExceptionFilter)
export class XeroDashboardController {
  constructor(
    private readonly dashboard: XeroDashboardService,
    private readonly plReport: XeroPLReportService,
    private readonly bsReport: XeroBSReportService,
    private readonly txReport: XeroTxReportService,
  ) {}

  // ─── Tenant picker ────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('tenants')
  @ApiOperation({
    summary: 'List Xero tenants available for the multi-select dropdown',
  })
  @ApiResponse({
    status: 200,
    description: 'All active, non-ignored Xero organisations for the client',
  })
  listTenants(@CurrentUser() actor: AuthenticatedUser) {
    return this.dashboard.listSelectableTenants(this.requireClientId(actor));
  }

  // ─── Full dashboard payload ───────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get()
  @ApiOperation({
    summary:
      'Consolidated financial dashboard across selected Xero tenants (full payload)',
  })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'fromDate', required: false, type: String })
  @ApiQuery({ name: 'toDate', required: false, type: String })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  async getDashboard(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    const clientId = this.requireClientId(actor);
    // #region debug-point E:xero-dashboard-controller-entry
    await (typeof (globalThis as any).fetch === 'function'
      ? fetch('http://127.0.0.1:7777/event', {
          method: 'POST',
          body: JSON.stringify({
            sessionId: 'xero-dashboard-no-data',
            runId: 'pre',
            hypothesisId: 'E',
            location: 'xero-dashboard.controller.ts:getDashboard',
            msg: '[DEBUG] xero_dashboard_controller_entry',
            data: {
              clientId,
              tenantIds: q.tenantIds ?? [],
              fromDate: q.fromDate ?? null,
              toDate: q.toDate ?? null,
              force: q.force ?? null,
            },
            ts: Date.now(),
          }),
        }).catch(() => {})
      : Promise.resolve());
    // #endregion
    try {
      const out = await this.dashboard.getDashboard(clientId, {
        tenantIds: q.tenantIds,
        fromDate: q.fromDate,
        toDate: q.toDate,
        force: q.force,
      });
      // #region debug-point A:xero-dashboard-controller-ok
      await (typeof (globalThis as any).fetch === 'function'
        ? fetch('http://127.0.0.1:7777/event', {
            method: 'POST',
            body: JSON.stringify({
              sessionId: 'xero-dashboard-no-data',
              runId: 'pre',
              hypothesisId: 'A',
              location: 'xero-dashboard.controller.ts:getDashboard',
              msg: '[DEBUG] xero_dashboard_controller_ok',
              data: {
                tenantsIncluded: Array.isArray((out as any)?.tenantsIncluded)
                  ? (out as any).tenantsIncluded.length
                  : null,
              },
              ts: Date.now(),
            }),
          }).catch(() => {})
        : Promise.resolve());
      // #endregion
      return out;
    } catch (err) {
      // #region debug-point A:xero-dashboard-controller-error
      await (typeof (globalThis as any).fetch === 'function'
        ? fetch('http://127.0.0.1:7777/event', {
            method: 'POST',
            body: JSON.stringify({
              sessionId: 'xero-dashboard-no-data',
              runId: 'pre',
              hypothesisId: 'A',
              location: 'xero-dashboard.controller.ts:getDashboard',
              msg: '[DEBUG] xero_dashboard_controller_error',
              data: { error: err instanceof Error ? err.message : String(err) },
              ts: Date.now(),
            }),
          }).catch(() => {})
        : Promise.resolve());
      // #endregion
      throw err;
    }
  }

  // ─── Card-by-card endpoints (each links to its own deeper report view) ───

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('summary')
  @ApiOperation({
    summary:
      'Top KPI cards: Cash & Bank, Total Income (YTD), Total Expenses, Net Profit',
  })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'fromDate', required: false, type: String })
  @ApiQuery({ name: 'toDate', required: false, type: String })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  getSummary(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getTopSummary(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
      force: q.force,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('balance-sheet')
  @ApiOperation({
    summary: 'Balance sheet summary: Total Assets / Liabilities / Equity',
  })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  getBalanceSheet(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getBalanceSheetSummary(
      this.requireClientId(actor),
      q.tenantIds,
      q.force,
    );
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('profit-and-loss')
  @ApiOperation({
    summary: 'Profit & Loss summary: Gross Profit, Net Profit, profit margin',
  })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'fromDate', required: false, type: String })
  @ApiQuery({ name: 'toDate', required: false, type: String })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  getProfitAndLoss(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getProfitAndLossSummary(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
      force: q.force,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('counts')
  @ApiOperation({
    summary:
      'Counts row: Employees, Active Contacts, Accounts Receivable, Accounts Payable',
  })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  getCounts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getCounts(this.requireClientId(actor), q.tenantIds, q.force);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('trend')
  @ApiOperation({
    summary: 'Income vs Expenses trend (12 monthly buckets, consolidated)',
  })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'fromDate', required: false, type: String })
  @ApiQuery({ name: 'toDate', required: false, type: String })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  getTrend(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getIncomeExpenseTrend(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
      force: q.force,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('recent-invoices')
  @ApiOperation({ summary: 'Recent invoices across selected tenants' })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  getRecentInvoices(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
    @Query('limit') limit?: string,
  ) {
    return this.dashboard.getRecentInvoices(
      this.requireClientId(actor),
      q.tenantIds,
      limit ? Number(limit) : 10,
      q.force,
    );
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('recent-bank-transactions')
  @ApiOperation({ summary: 'Recent bank transactions across selected tenants' })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  getRecentBankTransactions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
    @Query('limit') limit?: string,
  ) {
    return this.dashboard.getRecentBankTransactions(
      this.requireClientId(actor),
      q.tenantIds,
      limit ? Number(limit) : 10,
      q.force,
    );
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('quick-stats')
  @ApiOperation({
    summary:
      'Quick stats: Outstanding Quotes, Repeating Invoices Due, Total Payments, Current Balance, Net Cash Flow',
  })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'fromDate', required: false, type: String })
  @ApiQuery({ name: 'toDate', required: false, type: String })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  getQuickStats(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getQuickStats(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
      force: q.force,
    });
  }

  // ─── Drill-through reports ────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('reports/profit-and-loss')
  @ApiOperation({
    summary:
      'Consolidated Profit & Loss report across selected Xero tenants (full statement)',
  })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'fromDate', required: false, type: String })
  @ApiQuery({ name: 'toDate', required: false, type: String })
  @ApiQuery({ name: 'periods', required: false, type: Number, description: '0–11 comparison periods' })
  @ApiQuery({ name: 'timeframe', required: false, enum: ['MONTH', 'QUARTER', 'YEAR'] })
  @ApiQuery({ name: 'trackingCategoryID', required: false, type: String })
  @ApiQuery({ name: 'trackingOptionID', required: false, type: String })
  @ApiQuery({ name: 'standardLayout', required: false, type: Boolean })
  @ApiQuery({ name: 'paymentsOnly', required: false, type: Boolean, description: 'true = cash basis' })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  getProfitAndLossReport(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroPLReportQueryDto,
  ) {
    return this.plReport.getProfitAndLoss(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
      periods: q.periods,
      timeframe: q.timeframe,
      trackingCategoryID: q.trackingCategoryID,
      trackingOptionID: q.trackingOptionID,
      standardLayout: q.standardLayout,
      paymentsOnly: q.paymentsOnly,
      force: q.force,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('reports/balance-sheet')
  @ApiOperation({
    summary:
      'Consolidated Balance Sheet report across selected Xero tenants (full statement)',
  })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'date', required: false, type: String, description: 'Point-in-time balance date' })
  @ApiQuery({ name: 'periods', required: false, type: Number, description: '0–11 comparison periods (walks backwards)' })
  @ApiQuery({ name: 'timeframe', required: false, enum: ['MONTH', 'QUARTER', 'YEAR'] })
  @ApiQuery({ name: 'trackingOptionID1', required: false, type: String })
  @ApiQuery({ name: 'trackingOptionID2', required: false, type: String })
  @ApiQuery({ name: 'standardLayout', required: false, type: Boolean })
  @ApiQuery({ name: 'paymentsOnly', required: false, type: Boolean, description: 'true = cash basis' })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  getBalanceSheetReport(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroBSReportQueryDto,
  ) {
    return this.bsReport.getBalanceSheet(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      date: q.date,
      periods: q.periods,
      timeframe: q.timeframe,
      trackingOptionID1: q.trackingOptionID1,
      trackingOptionID2: q.trackingOptionID2,
      standardLayout: q.standardLayout,
      paymentsOnly: q.paymentsOnly,
      force: q.force,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('reports/transactions')
  @ApiOperation({
    summary: 'Consolidated transaction report across selected Xero tenants',
  })
  getTransactionsReport(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroTxReportQueryDto,
  ) {
    return this.txReport.getTransactions(this.requireClientId(actor), q);
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private requireClientId(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new Error('Client context required');
    return actor.clientId;
  }
}
