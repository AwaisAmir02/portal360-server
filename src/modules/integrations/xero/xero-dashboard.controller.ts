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
import { XeroDashboardService } from './xero-dashboard.service';
import { XeroPLReportService } from './xero-pl-report.service';
import { XeroBSReportService } from './xero-bs-report.service';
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
  getDashboard(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getDashboard(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
    });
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
  getSummary(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getTopSummary(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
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
  getProfitAndLoss(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getProfitAndLossSummary(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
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
  getCounts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getCounts(this.requireClientId(actor), q.tenantIds);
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
  getTrend(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getIncomeExpenseTrend(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('recent-invoices')
  @ApiOperation({ summary: 'Recent invoices across selected tenants' })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getRecentInvoices(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
    @Query('limit') limit?: string,
  ) {
    return this.dashboard.getRecentInvoices(
      this.requireClientId(actor),
      q.tenantIds,
      limit ? Number(limit) : 10,
    );
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('recent-bank-transactions')
  @ApiOperation({ summary: 'Recent bank transactions across selected tenants' })
  @ApiQuery({ name: 'tenantIds', required: false, type: String, isArray: true })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getRecentBankTransactions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
    @Query('limit') limit?: string,
  ) {
    return this.dashboard.getRecentBankTransactions(
      this.requireClientId(actor),
      q.tenantIds,
      limit ? Number(limit) : 10,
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
  getQuickStats(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() q: XeroDashboardQueryDto,
  ) {
    return this.dashboard.getQuickStats(this.requireClientId(actor), {
      tenantIds: q.tenantIds,
      fromDate: q.fromDate,
      toDate: q.toDate,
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
    });
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private requireClientId(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new Error('Client context required');
    return actor.clientId;
  }
}
