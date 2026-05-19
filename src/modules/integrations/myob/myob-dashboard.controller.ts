import {
  Controller,
  Get,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { MyobDashboardService } from './myob-dashboard.service';

@ApiTags('Integrations — MYOB (Dashboard)')
@Controller('integrations/myob/dashboard')
export class MyobDashboardController {
  constructor(private readonly dashboard: MyobDashboardService) {}

  private requireClientId(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new Error('Client context required');
    return actor.clientId;
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('companies')
  @ApiOperation({ summary: 'List MYOB company files available for the multi-select dropdown' })
  listCompanies(@CurrentUser() actor: AuthenticatedUser) {
    return this.dashboard.listSelectableCompanies(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('health')
  @ApiOperation({ summary: 'Lightweight MYOB connection health probe' })
  getHealth(@CurrentUser() actor: AuthenticatedUser) {
    return this.dashboard.getHealth(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get()
  @ApiOperation({ summary: 'Full consolidated MYOB financial dashboard' })
  getDashboard(@CurrentUser() actor: AuthenticatedUser) {
    return this.dashboard.getDashboard(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('summary')
  @ApiOperation({ summary: 'Top KPI cards: Cash & Bank, Total Income, Total Expenses, Net Profit' })
  getSummary(@CurrentUser() actor: AuthenticatedUser) {
    return this.dashboard.getTopSummary(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('balance-sheet')
  @ApiOperation({ summary: 'Balance sheet summary: Total Assets, Liabilities, Equity' })
  getBalanceSheet(@CurrentUser() actor: AuthenticatedUser) {
    return this.dashboard.getBalanceSheetSummary(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('profit-and-loss')
  @ApiOperation({ summary: 'Profit & Loss summary' })
  getProfitAndLoss(@CurrentUser() actor: AuthenticatedUser) {
    return this.dashboard.getProfitAndLossSummary(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('counts')
  @ApiOperation({ summary: 'Counts: Customers, Suppliers, Employees, AR, AP' })
  getCounts(@CurrentUser() actor: AuthenticatedUser) {
    return this.dashboard.getCounts(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('trend')
  @ApiOperation({ summary: 'Income vs Expenses trend (monthly buckets)' })
  getTrend(@CurrentUser() actor: AuthenticatedUser) {
    return this.dashboard.getIncomeExpenseTrend(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('recent-invoices')
  @ApiOperation({ summary: 'Recent invoices' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getRecentInvoices(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('limit') limit?: string,
  ) {
    return this.dashboard.getRecentInvoices(
      this.requireClientId(actor),
      limit ? Number(limit) : 10,
    );
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('recent-transactions')
  @ApiOperation({ summary: 'Recent banking transactions (spend & receive money)' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getRecentTransactions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('limit') limit?: string,
  ) {
    return this.dashboard.getRecentTransactions(
      this.requireClientId(actor),
      limit ? Number(limit) : 10,
    );
  }
}
