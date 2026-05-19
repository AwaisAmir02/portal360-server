import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Res,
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
import { QuickbooksCallbackDto } from './dto/quickbooks-callback.dto';
import { UpdateQuickbooksOnboardingDto } from './dto/quickbooks-onboarding.dto';
import { CreateQuickbooksInvoiceDto } from './dto/quickbooks-invoice.dto';
import { QuickbooksIntegrationService } from './quickbooks-integration.service';
import { QuickBooksPushService } from './quickbooks-push.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { handleOAuthBrowserCallback } from '../oauth-browser-redirect.handler';

@ApiTags('Integrations — QuickBooks')
@Controller('integrations/quickbooks')
export class QuickbooksIntegrationController {
  constructor(
    private readonly quickbooks: QuickbooksIntegrationService,
    private readonly push: QuickBooksPushService,
    private readonly syncLog: IntegrationSyncLogService,
  ) { }

  // ─── OAuth / Connection ────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('authorize')
  @ApiOperation({ summary: 'Get QuickBooks Online OAuth authorization URL' })
  @ApiResponse({ status: 200, description: 'URL and state for OAuth' })
  authorize(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.buildAuthorizeResponse(actor);
  }

  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'OAuth redirect from Intuit (browser GET — includes realmId)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  @ApiQuery({ name: 'realmId', required: true, description: 'Intuit company realm id' })
  callbackGet(
    @Res({ passthrough: false }) res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('realmId') realmId?: string,
  ) {
    return handleOAuthBrowserCallback(
      res,
      'QUICKBOOKS',
      { code, state },
      () => this.quickbooks.completeOAuth(code!.trim(), state!.trim(), realmId?.trim()),
    );
  }

  @Public()
  @Post('callback')
  @ApiOperation({ summary: 'OAuth callback JSON (for SPA / programmatic flows)' })
  @ApiBody({ type: QuickbooksCallbackDto })
  callbackPost(@Body() dto: QuickbooksCallbackDto) {
    return this.quickbooks.completeOAuth(dto.code, dto.state, dto.realmId?.trim());
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Delete('disconnect')
  @ApiOperation({ summary: 'Disconnect QuickBooks and remove stored tokens' })
  disconnect(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.disconnect(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('disconnect')
  @ApiOperation({ summary: 'Disconnect QuickBooks (POST alias)' })
  disconnectPost(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.disconnect(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('connection-status')
  @ApiOperation({ summary: 'Get QuickBooks connection health and token freshness' })
  connectionStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.getConnectionStatus(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('status')
  @ApiOperation({ summary: 'Alias for connection-status' })
  status(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.getConnectionStatus(actor);
  }

  /** Xero-parity alias — frontend may call /auth-url */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('auth-url')
  @ApiOperation({ summary: 'Alias for GET /authorize — returns QuickBooks OAuth URL' })
  authUrl(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.buildAuthorizeResponse(actor);
  }

  // ─── Sync ──────────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('sync-all')
  @ApiOperation({ summary: 'Trigger a full background sync of all QuickBooks resources' })
  syncAll(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.triggerSyncAll(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('sync')
  @ApiOperation({ summary: 'Alias for sync-all' })
  sync(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.triggerSyncAll(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('retry-sync')
  @ApiOperation({ summary: 'Retry the last failed sync (same as sync-all)' })
  retrySync(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.retrySyncAll(actor);
  }

  // ─── Company (Tenant) Management ──────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('companies')
  @ApiOperation({ summary: 'List all connected QuickBooks companies (tenants) for this workspace' })
  listCompanies(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.listCompanies(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('companies/stats')
  @ApiOperation({ summary: 'List companies with sync record counts' })
  listCompaniesWithStats(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.listCompaniesWithStats(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Delete('companies/:realmId')
  @ApiOperation({ summary: 'Disconnect a specific QuickBooks company (ignores it from syncs)' })
  disconnectCompany(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('realmId') realmId: string,
  ) {
    return this.quickbooks.disconnectCompany(actor, realmId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('companies/:realmId/primary')
  @ApiOperation({ summary: 'Set a company as the primary QuickBooks organisation' })
  setPrimary(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('realmId') realmId: string,
  ) {
    return this.quickbooks.setPrimaryCompany(actor, realmId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('companies/:realmId/ignore')
  @ApiOperation({ summary: 'Ignore a QuickBooks company from syncs' })
  ignoreCompany(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('realmId') realmId: string,
  ) {
    return this.quickbooks.setCompanyIgnored(actor, realmId, true);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('companies/:realmId/restore')
  @ApiOperation({ summary: 'Restore an ignored QuickBooks company' })
  restoreCompany(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('realmId') realmId: string,
  ) {
    return this.quickbooks.setCompanyIgnored(actor, realmId, false);
  }

  // ─── Company Info ──────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('company-info')
  @ApiOperation({ summary: 'Get the synced QuickBooks company info' })
  getCompanyInfo(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.getCompanyInfo(this.requireClientId(actor));
  }

  // ─── Contacts (Customers) ──────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('contacts')
  @ApiOperation({ summary: 'List synced QuickBooks customers (paginated)' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getContacts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.quickbooks.getContacts(this.requireClientId(actor), {
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('contacts/search/suggestions')
  @ApiOperation({ summary: 'Customer search suggestions (typeahead)' })
  @ApiQuery({ name: 'q', required: true })
  getContactSuggestions(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('q') q: string,
  ) {
    return this.quickbooks.getContactSuggestions(this.requireClientId(actor), q ?? '');
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('contacts/:contactId')
  @ApiOperation({ summary: 'Get a single synced QuickBooks customer by external Id' })
  getContact(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('contactId') contactId: string,
  ) {
    return this.quickbooks.findSyncedRecord(this.requireClientId(actor), 'Customer', contactId);
  }

  /** Alias — frontend may call /synced-contacts */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('synced-contacts')
  @ApiOperation({ summary: 'Alias for GET /contacts' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getSyncedContacts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.quickbooks.getContacts(this.requireClientId(actor), {
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  // ─── Vendors ───────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('vendors')
  @ApiOperation({ summary: 'List synced QuickBooks vendors (paginated)' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getVendors(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.quickbooks.getVendors(this.requireClientId(actor), {
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('vendors/:vendorId')
  @ApiOperation({ summary: 'Get a single synced QuickBooks vendor by external Id' })
  getVendor(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('vendorId') vendorId: string,
  ) {
    return this.quickbooks.findSyncedRecord(this.requireClientId(actor), 'Vendor', vendorId);
  }

  // ─── Accounts ──────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('accounts')
  @ApiOperation({ summary: 'List synced QuickBooks accounts (paginated, with optional type filter)' })
  @ApiQuery({ name: 'type', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getAccounts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('type') type?: string,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.quickbooks.getAccounts(this.requireClientId(actor), {
      type,
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('accounts/:accountId')
  @ApiOperation({ summary: 'Get a single synced QuickBooks account by external Id' })
  getAccount(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('accountId') accountId: string,
  ) {
    return this.quickbooks.findSyncedRecord(this.requireClientId(actor), 'Account', accountId);
  }

  // ─── Invoices ──────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('invoices')
  @ApiOperation({ summary: 'List synced QuickBooks invoices (paginated)' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getInvoices(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.quickbooks.getInvoices(this.requireClientId(actor), {
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('invoices/:invoiceId')
  @ApiOperation({ summary: 'Get a single synced QuickBooks invoice by external Id' })
  getInvoice(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('invoiceId') invoiceId: string,
  ) {
    return this.quickbooks.findSyncedRecord(this.requireClientId(actor), 'Invoice', invoiceId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('invoices')
  @ApiOperation({ summary: 'Create an invoice in QuickBooks Online' })
  @ApiBody({ type: CreateQuickbooksInvoiceDto })
  @ApiResponse({ status: 200, description: 'Invoice created and mirrored locally' })
  createInvoice(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateQuickbooksInvoiceDto,
  ) {
    return this.quickbooks.createInvoice(actor, dto);
  }

  // ─── Onboarding ────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('onboarding-status')
  @ApiOperation({ summary: 'Get QuickBooks onboarding status for the current workspace' })
  getOnboarding(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.getOnboardingStatus(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('onboarding-status')
  @ApiOperation({ summary: 'Update QuickBooks onboarding status' })
  @ApiBody({ type: UpdateQuickbooksOnboardingDto })
  updateOnboarding(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateQuickbooksOnboardingDto,
  ) {
    return this.quickbooks.updateOnboardingStatus(actor, dto);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/customer')
  @ApiOperation({ summary: 'Push contacts to QuickBooks. Empty body = bulk push all CRM leads; with portalId = single push.' })
  pushCustomer(@CurrentUser() actor: AuthenticatedUser, @Body() body: {
    portalId?: string; displayName?: string; firstName?: string;
    lastName?: string; email?: string; phone?: string; companyName?: string;
  } = {}) {
    if (!body.portalId) {
      return this.push.bulkPushCustomers(actor.clientId!);
    }
    if (!body.displayName) throw new BadRequestException('displayName required for single-customer push');
    return this.push.pushCustomer(actor.clientId!, body as Parameters<typeof this.push.pushCustomer>[1]);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/invoice')
  @ApiOperation({ summary: 'Push invoice to QuickBooks. portalId, customerQbId and lineItems required for single push.' })
  pushInvoice(@CurrentUser() actor: AuthenticatedUser, @Body() body: {
    portalId?: string; customerQbId?: string;
    lineItems?: Array<{ description: string; amount: number; quantity?: number; unitPrice?: number }>;
    txnDate?: string; dueDate?: string; docNumber?: string;
  } = {}) {
    if (!body.portalId) {
      return { pushed: 0, failed: 0, errors: [], message: 'Invoice bulk push requires individual portalId. Use the sync button on a specific invoice.' };
    }
    if (!body.customerQbId || !body.lineItems?.length) {
      throw new BadRequestException('portalId, customerQbId, lineItems required');
    }
    return this.push.pushInvoice(actor.clientId!, body as Parameters<typeof this.push.pushInvoice>[1]);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('sync-logs')
  @ApiOperation({ summary: 'QuickBooks sync logs' })
  getSyncLogs(@CurrentUser() actor: AuthenticatedUser,
    @Query('entityType') entityType?: string, @Query('status') status?: string,
    @Query('take') take?: string, @Query('skip') skip?: string,
  ) {
    return this.syncLog.findLogs({
      clientId: actor.clientId!, provider: 'QUICKBOOKS',
      entityType, status, take: take ? +take : 50, skip: skip ? +skip : 0
    });
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  private requireClientId(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new BadRequestException('Client context required');
    return actor.clientId;
  }
}
