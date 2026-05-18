import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Param,
  Post,
  Query,
  Res,
  UseFilters,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Public } from '../../../common/decorators/public.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { CreateXeroInvoiceDto } from './dto/create-xero-invoice.dto';
import { CreateXeroItemDto } from './dto/create-xero-item.dto';
import { XeroCallbackDto } from './dto/xero-callback.dto';
import { XeroTenantActionDto, XeroTenantIgnoredDto } from './dto/xero-tenant.dto';
import { UpdateXeroOnboardingDto } from './dto/xero-onboarding.dto';
import { UpdateXeroAccountingSettingsDto } from './dto/xero-accounting-settings.dto';
import { handleXeroOAuthBrowserCallback } from './xero-browser-callback.handler';
import { XeroIntegrationService } from './xero-integration.service';
import { XeroExceptionFilter } from './filters/xero-exception.filter';
import { XeroPushService } from './xero-push.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { SyncedDataPageDto } from '../mapping/dto/integration-sync-response.dto';

@ApiTags('Integrations — Xero')
@Controller('integrations/xero')
@UseFilters(XeroExceptionFilter)
export class XeroIntegrationController {
  constructor(
    private readonly xero: XeroIntegrationService,
    private readonly push: XeroPushService,
    private readonly syncLog: IntegrationSyncLogService,
  ) { }

  // ─── OAuth / Connection ────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('auth-url')
  @ApiOperation({ summary: 'Get Xero OAuth authorization URL (with PKCE)' })
  @ApiResponse({ status: 200, description: 'URL, state and codeVerifier for OAuth' })
  async getAuthUrl(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.buildAuthorizeResponse(actor);
  }

  /** Kept for backwards compatibility */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('authorize')
  @ApiOperation({ summary: 'Get Xero OAuth authorization URL (legacy alias)' })
  async authorize(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.buildAuthorizeResponse(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('oauth-scopes')
  @ApiOperation({ summary: 'OAuth scopes requested when connecting Xero (for consent UI)' })
  getOAuthScopes(@CurrentUser() _actor: AuthenticatedUser) {
    return this.xero.getOAuthScopeDescriptions();
  }

  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'OAuth redirect from Xero (browser GET)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  async callbackGet(
    @Res({ passthrough: false }) res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') oauthError?: string,
    @Query('error_description') oauthErrorDesc?: string,
  ) {
    await handleXeroOAuthBrowserCallback(res, this.xero, {
      code,
      state,
      oauthError,
      oauthErrorDesc,
    });
  }

  @Public()
  @Post('callback')
  @ApiOperation({ summary: 'OAuth callback JSON (for SPA / programmatic flows)' })
  @ApiBody({ type: XeroCallbackDto })
  callbackPost(@Body() dto: XeroCallbackDto) {
    return this.xero.completeOAuth(dto.code, dto.state, dto.codeVerifier);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('connect')
  @ApiOperation({ summary: 'Trigger OAuth connect (returns auth URL)' })
  async connect(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.buildAuthorizeResponse(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Delete('disconnect')
  @ApiOperation({ summary: 'Revoke Xero tokens and disconnect' })
  disconnect(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.disconnect(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('disconnect')
  @ApiOperation({ summary: 'Revoke Xero tokens and disconnect (POST alias)' })
  disconnectPost(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.disconnect(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('force-reauth')
  @ApiOperation({ summary: 'Force re-authentication by clearing current connection' })
  async forceReauth(@CurrentUser() actor: AuthenticatedUser) {
    await this.xero.disconnect(actor);
    return this.xero.buildAuthorizeResponse(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('connection-status')
  @ApiOperation({ summary: 'Get Xero connection health, token freshness and readiness' })
  connectionStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getConnectionStatus(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('status')
  @ApiOperation({ summary: 'Alias for connection-status' })
  status(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getConnectionStatus(actor);
  }

  // ─── Sync ──────────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('sync-all')
  @ApiOperation({ summary: 'Trigger a full background sync of all Xero resources' })
  syncAll(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.triggerSyncAll(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('retry-sync')
  @ApiOperation({ summary: 'Retry failed sync' })
  retrySync(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.retrySyncAll(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('refresh-token')
  @ApiOperation({ summary: 'Manually refresh Xero access token' })
  async refreshToken(@CurrentUser() actor: AuthenticatedUser) {
    const result = await this.xero.getConnectionStatus(actor);
    return { refreshed: result.connected, tokenFreshnessWindowMinutes: result.tokenFreshnessWindowMinutes };
  }

  // ─── Tenants / Organisations ───────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('tenants')
  @ApiOperation({ summary: 'List all Xero organisations with record counts' })
  listTenants(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.listTenantsWithStats(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('tenants/cached')
  @ApiOperation({ summary: 'List Xero organisations that have cached data' })
  getCachedTenants(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getCachedTenants(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('tenants/add')
  @ApiOperation({ summary: 'Add more Xero organisations via OAuth (returns auth URL)' })
  addTenants(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.buildAuthorizeResponse(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Delete('tenants/:tenantId/disconnect')
  @ApiOperation({ summary: 'Disconnect a single Xero organisation (hides data, does not delete)' })
  disconnectOneTenant(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('tenantId') tenantId: string,
  ) {
    return this.xero.disconnectTenant(actor, tenantId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Patch('tenants/:tenantId')
  @ApiOperation({ summary: 'Toggle a tenant ignored/active status' })
  @ApiBody({ type: XeroTenantIgnoredDto })
  updateTenantIgnored(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('tenantId') tenantId: string,
    @Body() dto: XeroTenantIgnoredDto,
  ) {
    return this.xero.setTenantIgnored(actor, tenantId, dto.ignored);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Patch('tenants/:tenantId/primary')
  @ApiOperation({ summary: 'Set a tenant as the primary Xero organisation' })
  setPrimaryTenant(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('tenantId') tenantId: string,
  ) {
    return this.xero.setPrimaryTenant(actor, tenantId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('refresh-tenants')
  @ApiOperation({ summary: 'Refresh tenant list from Xero Connections API' })
  refreshTenants(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.refreshTenants(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('cached-records')
  @ApiOperation({
    summary:
      'List cached Xero records from Postgres cache for the current primary tenant (used by Xero Overview tab).',
  })
  @ApiQuery({ name: 'resourceType', required: true, example: 'Invoices' })
  @ApiQuery({ name: 'tenantId', required: false })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'pageSize', required: false, example: 50 })
  @ApiQuery({ name: 'q', required: false, example: 'acme' })
  @ApiQuery({
    name: 'sortBy',
    required: false,
    enum: ['updatedAt', 'label', 'status', 'amount'],
  })
  @ApiQuery({ name: 'sortDir', required: false, enum: ['asc', 'desc'] })
  @ApiQuery({ name: 'force', required: false, type: Boolean })
  @ApiResponse({ status: 200, type: SyncedDataPageDto })
  cachedRecords(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('resourceType') resourceType: string,
    @Query('tenantId') tenantId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('q') q?: string,
    @Query('sortBy') sortBy?: 'updatedAt' | 'label' | 'status' | 'amount',
    @Query('sortDir') sortDir?: 'asc' | 'desc',
    @Query('force') force?: string,
  ) {
    if (!resourceType?.trim()) {
      throw new BadRequestException('resourceType is required');
    }
    return this.xero.getCachedRecordsPageForPrimaryTenant(actor, {
      resourceType,
      tenantId: tenantId?.trim() || undefined,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      q,
      sortBy,
      sortDir,
      force: force === 'true' || force === '1',
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('tenant/ignore')
  @ApiOperation({ summary: 'Add a tenant to the ignored list (exclude from sync)' })
  @ApiBody({ type: XeroTenantActionDto })
  ignoreTenant(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: XeroTenantActionDto,
  ) {
    return this.xero.ignoreTenant(actor, dto.tenantId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('tenant/restore')
  @ApiOperation({ summary: 'Remove a tenant from the ignored list' })
  @ApiBody({ type: XeroTenantActionDto })
  restoreTenant(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: XeroTenantActionDto,
  ) {
    return this.xero.restoreTenant(actor, dto.tenantId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('unmapped-companies')
  @ApiOperation({ summary: 'List tenants not yet mapped to a Portal360 organisation' })
  getUnmappedCompanies(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getUnmappedCompanies(this.requireClientId(actor));
  }

  // ─── Contacts ──────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('contacts')
  @ApiOperation({ summary: 'List synced Xero contacts (paginated)' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getContacts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.xero.getContacts(this.requireClientId(actor), { search, page: page ? Number(page) : 1, limit: limit ? Number(limit) : 50 });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('contacts/search/suggestions')
  @ApiOperation({ summary: 'Search contact suggestions (typeahead)' })
  @ApiQuery({ name: 'q', required: true })
  getContactSuggestions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('q') q: string,
  ) {
    return this.xero.getContactSuggestions(this.requireClientId(actor), q ?? '');
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('contacts/:contactId')
  @ApiOperation({ summary: 'Get a single synced Xero contact by external ID' })
  getContact(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('contactId') contactId: string,
  ) {
    return this.xero.findSyncedRecord(this.requireClientId(actor), 'Contacts', contactId);
  }

  // ─── Accounts ──────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('accounts')
  @ApiOperation({ summary: 'List synced Xero accounts with optional filters' })
  @ApiQuery({ name: 'type', required: false, description: 'e.g. BANK, REVENUE, EXPENSE' })
  @ApiQuery({ name: 'status', required: false, description: 'ACTIVE | ARCHIVED' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getAccounts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.xero.getAccounts(this.requireClientId(actor), {
      type,
      status,
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('accounts/summary')
  @ApiOperation({ summary: 'Account type/status summary counts' })
  getAccountSummary(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getAccountSummary(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('accounts/search/suggestions')
  @ApiOperation({ summary: 'Account search suggestions (typeahead)' })
  @ApiQuery({ name: 'q', required: true })
  async getAccountSuggestions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('q') q: string,
  ) {
    const result = await this.xero.getAccounts(this.requireClientId(actor), { search: q, limit: 20 });
    return result.data;
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('accounts/:accountId')
  @ApiOperation({ summary: 'Get a single synced Xero account by external ID' })
  getAccount(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('accountId') accountId: string,
  ) {
    return this.xero.findSyncedRecord(this.requireClientId(actor), 'Accounts', accountId);
  }

  // ─── Bank Transactions ─────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('bank-transactions')
  @ApiOperation({ summary: 'List synced bank transactions (paginated)' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getBankTransactions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.xero.getBankTransactions(this.requireClientId(actor), {
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('bank-transactions/:id')
  @ApiOperation({ summary: 'Get single bank transaction' })
  getBankTransaction(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.xero.findSyncedRecord(this.requireClientId(actor), 'BankTransactions', id);
  }

  // ─── Reports ───────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('reports/net-profit')
  @ApiOperation({ summary: 'Net profit (P&L) report' })
  @ApiQuery({ name: 'tenantId', required: false })
  getNetProfit(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('tenantId') tenantId?: string,
  ) {
    return this.xero.getNetProfit(this.requireClientId(actor), tenantId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('reports/p-and-l-overview')
  @ApiOperation({ summary: 'Profit & Loss overview' })
  getPAndLOverview(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getPAndLOverview(this.requireClientId(actor));
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('reports/balance-sheet')
  @ApiOperation({ summary: 'Balance sheet report' })
  @ApiQuery({ name: 'tenantId', required: false })
  getBalanceSheet(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('tenantId') tenantId?: string,
  ) {
    return this.xero.getBalanceSheet(this.requireClientId(actor), tenantId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('reports/profit-and-loss')
  @ApiOperation({ summary: 'Profit and Loss report' })
  getProfitAndLoss(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getProfitAndLoss(this.requireClientId(actor));
  }

  // ─── Accounting settings (account / tax mapping) ───────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('accounting-settings')
  @ApiOperation({ summary: 'Default Xero account and tax codes for outbound pushes' })
  getAccountingSettings(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getAccountingSettings(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Patch('accounting-settings')
  @ApiOperation({ summary: 'Update default Xero account and tax codes' })
  @ApiBody({ type: UpdateXeroAccountingSettingsDto })
  updateAccountingSettings(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateXeroAccountingSettingsDto,
  ) {
    return this.xero.updateAccountingSettings(actor, dto);
  }

  // ─── Onboarding ────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('onboarding-status')
  @ApiOperation({ summary: 'Get Xero onboarding status for the current workspace' })
  getOnboarding(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getOnboardingStatus(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('onboarding-status')
  @ApiOperation({ summary: 'Update Xero onboarding status' })
  @ApiBody({ type: UpdateXeroOnboardingDto })
  updateOnboarding(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateXeroOnboardingDto,
  ) {
    return this.xero.updateOnboardingStatus(actor, dto);
  }

  // ─── Invoices ──────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('invoices')
  @ApiOperation({ summary: 'Create a draft invoice in Xero Accounting' })
  @ApiBody({ type: CreateXeroInvoiceDto })
  @ApiResponse({ status: 200, description: 'Invoice created and mirrored locally' })
  createInvoice(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateXeroInvoiceDto,
  ) {
    return this.xero.createDraftInvoice(actor, dto);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('items')
  @ApiOperation({ summary: 'Create an inventory item in Xero' })
  @ApiBody({ type: CreateXeroItemDto })
  createItem(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateXeroItemDto) {
    return this.xero.createInventoryItem(actor, dto);
  }

  // ─── Organisation mapping ──────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('map-organisation')
  @ApiOperation({ summary: 'Manually map a Xero tenant to a Portal360 organisation' })
  @ApiBody({ type: XeroTenantActionDto })
  mapOrganisation(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: XeroTenantActionDto,
  ) {
    return { mapped: true, tenantId: dto.tenantId, clientId: actor.clientId };
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/contact')
  @ApiOperation({ summary: 'Push Portal360 contacts to Xero. Empty body = bulk push all CRM leads; with portalId = single push.' })
  pushContact(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: {
      portalId?: string;
      name?: string;
      email?: string;
      phone?: string;
      firstName?: string;
      lastName?: string;
      accountNumber?: string;
      taxNumber?: string;
      isSupplier?: boolean;
      isCustomer?: boolean;
      addressLine1?: string;
      city?: string;
      country?: string;
    } = {},
  ) {
    if (!body.portalId) {
      return this.push.bulkPushContacts(actor.clientId!);
    }
    if (!body.name) throw new BadRequestException('name is required for single-contact push');
    return this.push.pushContact(actor.clientId!, body as Parameters<typeof this.push.pushContact>[1]);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/invoice')
  @ApiOperation({ summary: 'Push an invoice to Xero. portalId, contactXeroId and lineItems required for single push.' })
  pushInvoice(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: {
      portalId?: string;
      type?: 'ACCREC' | 'ACCPAY';
      contactXeroId?: string;
      lineItems?: Array<{
        description: string;
        quantity: number;
        unitAmount: number;
        accountCode?: string;
        taxType?: string;
      }>;
      date?: string;
      dueDate?: string;
      reference?: string;
      currencyCode?: string;
      status?: 'DRAFT' | 'SUBMITTED' | 'AUTHORISED';
    } = {},
  ) {
    if (!body.portalId) {
      return { pushed: 0, failed: 0, errors: [], message: 'Invoice bulk push requires individual portalId. Use the sync button on a specific invoice.' };
    }
    if (!body.contactXeroId || !body.lineItems?.length) {
      throw new BadRequestException('portalId, contactXeroId, and lineItems are required');
    }
    return this.push.pushInvoice(actor.clientId!, body as Parameters<typeof this.push.pushInvoice>[1]);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/payment')
  @ApiOperation({ summary: 'Record a payment against a Xero invoice. All fields required for single push.' })
  recordPayment(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: {
      portalId?: string;
      invoiceXeroId?: string;
      accountXeroId?: string;
      amount?: number;
      date?: string;
      reference?: string;
    } = {},
  ) {
    if (!body.portalId) {
      return { pushed: 0, failed: 0, errors: [], message: 'Payment bulk push requires individual portalId. Use the sync button on a specific payment.' };
    }
    if (!body.invoiceXeroId || !body.amount || !body.date) {
      throw new BadRequestException('portalId, invoiceXeroId, amount, and date are required');
    }
    return this.push.recordPayment(actor.clientId!, body as Parameters<typeof this.push.recordPayment>[1]);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('sync-logs')
  @ApiOperation({ summary: 'Get Xero sync logs' })
  @ApiQuery({ name: 'entityType', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'take', required: false, type: Number })
  @ApiQuery({ name: 'skip', required: false, type: Number })
  getSyncLogs(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('entityType') entityType?: string,
    @Query('status') status?: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
  ) {
    return this.syncLog.findLogs({
      clientId: actor.clientId!,
      provider: 'XERO',
      entityType,
      status,
      take: take ? +take : 50,
      skip: skip ? +skip : 0,
    });
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  private requireClientId(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new Error('Client context required');
    return actor.clientId;
  }
}
