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
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Public } from '../../../common/decorators/public.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { MyobCallbackDto } from './dto/myob-callback.dto';
import { MyobSelectCompanyDto } from './dto/myob-select-company.dto';
import { MyobUpdateOnboardingDto } from './dto/myob-onboarding.dto';
import {
  MyobCreateContactDto,
  MyobCreateOrgsDto,
  MyobMapContactDto,
} from './dto/myob-contact-action.dto';
import { MyobIgnoreTenantDto, MyobRestoreTenantDto } from './dto/myob-ignore-tenant.dto';
import { MyobIntegrationService } from './myob-integration.service';
import { MyobPushService } from './myob-push.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { handleOAuthBrowserCallback } from '../oauth-browser-redirect.handler';

@ApiTags('Integrations — MYOB')
@Controller('integrations/myob')
export class MyobIntegrationController {
  constructor(
    private readonly myob: MyobIntegrationService,
    private readonly push: MyobPushService,
    private readonly syncLog: IntegrationSyncLogService,
  ) { }

  // ═══════════════════════════════════════════════════════════════
  // OAuth flow
  // ═══════════════════════════════════════════════════════════════

  /**
   * GET /integrations/myob/authorize
   * Returns the MYOB OAuth authorization URL + opaque state token.
   * Redirect the browser to `url`; MYOB will redirect back to the configured callback URI.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('authorize')
  @ApiOperation({ summary: 'Get MYOB OAuth authorization URL' })
  @ApiResponse({
    status: 200,
    description: 'Returns { url, state }. Open url in browser to start MYOB OAuth.',
  })
  async authorize(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.buildAuthorizeResponse(actor);
  }

  /** Xero-parity alias — frontend may call /auth-url */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('auth-url')
  @ApiOperation({ summary: 'Alias for GET /authorize — returns MYOB OAuth URL' })
  authUrl(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.buildAuthorizeResponse(actor);
  }

  /**
   * GET /integrations/myob/callback?code=…&state=…[&businessId=…]
   * Public endpoint — MYOB browser redirect handler.
   * businessId is sent by modern MYOB Business accounts.
   */
  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'OAuth redirect from MYOB (browser GET)' })
  @ApiQuery({ name: 'code', required: true, description: 'Authorization code from MYOB' })
  @ApiQuery({ name: 'state', required: true, description: 'Opaque state returned from /authorize' })
  @ApiQuery({ name: 'businessId', required: false, description: 'Business ID from MYOB Business accounts' })
  @ApiResponse({ status: 302, description: 'Redirects to frontend marketplace with connect_result params' })
  callbackGet(
    @Res({ passthrough: false }) res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('businessId') businessId?: string,
  ) {
    return handleOAuthBrowserCallback(
      res,
      'MYOB',
      { code, state },
      () => this.myob.completeOAuth(code!.trim(), state!.trim(), businessId?.trim()),
    );
  }

  /**
   * POST /integrations/myob/callback
   * Programmatic OAuth callback for SPA / mobile apps.
   */
  @Public()
  @Post('callback')
  @ApiOperation({ summary: 'OAuth callback JSON (SPA / mobile)' })
  @ApiBody({ type: MyobCallbackDto })
  @ApiResponse({ status: 200, description: 'Connection stored; returns company files list' })
  callbackPost(@Body() dto: MyobCallbackDto) {
    return this.myob.completeOAuth(dto.code, dto.state, dto.businessId);
  }

  // ═══════════════════════════════════════════════════════════════
  // Connection management
  // ═══════════════════════════════════════════════════════════════

  /**
   * GET /integrations/myob/status
   * Returns connection health, company file, last sync timestamp.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('status')
  @ApiOperation({ summary: 'Get MYOB connection status' })
  @ApiResponse({ status: 200, description: 'Connection metadata (no tokens returned)' })
  getStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.getConnectionStatus(actor);
  }

  /**
   * DELETE /integrations/myob/disconnect
   * Removes the stored MYOB connection and all encrypted tokens.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Delete('disconnect')
  @ApiOperation({ summary: 'Disconnect MYOB integration' })
  @ApiResponse({ status: 200, description: '{ disconnected: true, provider: "MYOB" }' })
  disconnect(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.disconnect(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('disconnect')
  @ApiOperation({ summary: 'Disconnect MYOB (POST alias)' })
  disconnectPost(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.disconnect(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('connection-status')
  @ApiOperation({ summary: 'Alias for GET /status — MYOB connection health' })
  connectionStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.getConnectionStatus(actor);
  }

  // ═══════════════════════════════════════════════════════════════
  // Company file selection
  // ═══════════════════════════════════════════════════════════════

  /**
   * GET /integrations/myob/companies
   * Lists available MYOB company files for the connected account.
   * Shows a single synthetic entry for modern MYOB Business accounts.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('companies')
  @ApiOperation({ summary: 'List MYOB company files' })
  @ApiResponse({ status: 200, description: 'Array of { Id, Name, Uri }' })
  listCompanyFiles(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.listCompanyFiles(actor);
  }

  /** 
   * GET /integrations/myob/companies/connected — lists all connected company files
   * (those already stored as MyobCompanyConnection rows)
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('companies/connected')
  @ApiOperation({ summary: 'List already-connected MYOB company files (stored in DB)' })
  listConnectedCompanies(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.listConnectedCompanies(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Delete('companies/:companyFileId')
  @ApiOperation({ summary: 'Disconnect a specific MYOB company file (ignores it from syncs)' })
  @ApiParam({ name: 'companyFileId', description: 'MYOB company file UID' })
  disconnectCompanyFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('companyFileId') companyFileId: string,
  ) {
    return this.myob.disconnectCompanyFile(actor, companyFileId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('companies/:companyFileId/primary')
  @ApiOperation({ summary: 'Set a company file as the primary MYOB organisation' })
  @ApiParam({ name: 'companyFileId', description: 'MYOB company file UID' })
  setPrimaryCompanyFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('companyFileId') companyFileId: string,
  ) {
    return this.myob.setPrimaryCompanyFile(actor, companyFileId);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('companies/:companyFileId/ignore')
  @ApiOperation({ summary: 'Ignore a company file from syncs' })
  ignoreCompanyFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('companyFileId') companyFileId: string,
  ) {
    return this.myob.setCompanyFileIgnored(actor, companyFileId, true);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('companies/:companyFileId/restore')
  @ApiOperation({ summary: 'Restore an ignored MYOB company file' })
  restoreCompanyFile(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('companyFileId') companyFileId: string,
  ) {
    return this.myob.setCompanyFileIgnored(actor, companyFileId, false);
  }

  /**
   * POST /integrations/myob/select-company
   * Finalizes which company file to use after the user picks from the list.
   * Resolves the legal company name from the MYOB /Company endpoint.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('select-company')
  @ApiOperation({ summary: 'Select a MYOB company file' })
  @ApiBody({ type: MyobSelectCompanyDto })
  @ApiResponse({ status: 200, description: 'Selected company details stored in connection metadata' })
  selectCompany(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: MyobSelectCompanyDto,
  ) {
    return this.myob.selectCompany(actor, dto);
  }

  // ═══════════════════════════════════════════════════════════════
  // Sync
  // ═══════════════════════════════════════════════════════════════

  /**
   * POST /integrations/myob/sync/full
   * Enqueues (or runs inline) a full sync of all 19 MYOB resource types.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('sync/full')
  @ApiOperation({ summary: 'Trigger full MYOB sync (all 19 resource types)' })
  @ApiResponse({ status: 200, description: '{ queued, ranInline, provider, jobType }' })
  syncFull(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.triggerSync(actor, 'full');
  }

  /**
   * POST /integrations/myob/sync/contacts
   * Convenience alias — runs the same full sync (contacts included).
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('sync/contacts')
  @ApiOperation({ summary: 'Trigger MYOB contact sync (alias for full sync)' })
  @ApiResponse({ status: 200, description: '{ queued, ranInline, provider, jobType }' })
  syncContacts(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.triggerSync(actor, 'full');
  }

  /**
   * POST /integrations/myob/sync/invoices
   * Convenience alias — runs the same full sync (invoices included).
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('sync/invoices')
  @ApiOperation({ summary: 'Trigger MYOB invoice sync (alias for full sync)' })
  @ApiResponse({ status: 200, description: '{ queued, ranInline, provider, jobType }' })
  syncInvoices(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.triggerSync(actor, 'full');
  }

  // ═══════════════════════════════════════════════════════════════
  // Synced data
  // ═══════════════════════════════════════════════════════════════

  /**
   * GET /integrations/myob/contacts?page=1&pageSize=50&q=search
   * Returns paginated synced MYOB customers with optional full-text search.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('contacts')
  @ApiOperation({ summary: 'List synced MYOB contacts (paginated)' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiQuery({ name: 'q', required: false, description: 'Search by name, email, or display ID' })
  @ApiResponse({ status: 200, description: '{ items, total, page, pageSize }' })
  getSyncedContacts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('q') q?: string,
  ) {
    return this.myob.getSyncedContacts(actor, {
      page: page ? parseInt(page, 10) : undefined,
      pageSize: pageSize ? parseInt(pageSize, 10) : undefined,
      q: q?.trim(),
    });
  }

  /**
   * GET /integrations/myob/invoices?page=1&pageSize=50&q=search
   * Returns paginated synced MYOB invoices with optional search.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('invoices')
  @ApiOperation({ summary: 'List synced MYOB invoices (paginated)' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  @ApiQuery({ name: 'q', required: false, description: 'Search by invoice number or customer name' })
  @ApiResponse({ status: 200, description: '{ items, total, page, pageSize }' })
  getSyncedInvoices(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('q') q?: string,
  ) {
    return this.myob.getSyncedInvoices(actor, {
      page: page ? parseInt(page, 10) : undefined,
      pageSize: pageSize ? parseInt(pageSize, 10) : undefined,
      q: q?.trim(),
    });
  }

  /**
   * GET /integrations/myob/unmapped-companies
   * Returns MYOB customers that have no MAPPED or IGNORED contact mapping.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('unmapped-companies')
  @ApiOperation({ summary: 'List MYOB companies not yet mapped to a CRM record' })
  @ApiResponse({ status: 200, description: 'Array of synced MYOB customer records without a mapping' })
  getUnmappedCompanies(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.getUnmappedCompanies(actor);
  }

  // ═══════════════════════════════════════════════════════════════
  // Dashboard
  // ═══════════════════════════════════════════════════════════════

  /**
   * GET /integrations/myob/dashboard/overview
   * Returns aggregated P&L and balance sheet metrics from the last sync.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('dashboard/overview')
  @ApiOperation({ summary: 'MYOB financial dashboard overview' })
  @ApiResponse({
    status: 200,
    description: '{ organisation, cards: { totalIncome, totalExpenses, netProfit, ... } }',
  })
  getDashboardOverview(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.getDashboardOverview(actor);
  }

  // ═══════════════════════════════════════════════════════════════
  // Onboarding
  // ═══════════════════════════════════════════════════════════════

  /**
   * GET /integrations/myob/onboarding/status
   * Returns the current onboarding step and completed steps list.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('onboarding/status')
  @ApiOperation({ summary: 'Get MYOB onboarding status' })
  @ApiResponse({
    status: 200,
    description: '{ connected, hasCompanySelected, currentStep, completedSteps }',
  })
  getOnboardingStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.getOnboardingStatus(actor);
  }

  /**
   * POST /integrations/myob/onboarding/status
   * Advances or updates the onboarding step (frontend-driven flow).
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('onboarding/status')
  @ApiOperation({ summary: 'Update MYOB onboarding step' })
  @ApiBody({ type: MyobUpdateOnboardingDto })
  @ApiResponse({ status: 200, description: '{ currentStep, completedSteps, lastUpdated }' })
  updateOnboardingStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: MyobUpdateOnboardingDto,
  ) {
    return this.myob.updateOnboardingStatus(actor, dto);
  }

  // ═══════════════════════════════════════════════════════════════
  // Contact mapping
  // ═══════════════════════════════════════════════════════════════

  /**
   * POST /integrations/myob/create-orgs-from-contacts
   * Bulk-registers MYOB contacts as PENDING ExternalContactMapping records.
   * The frontend can then create CRM records and call /contacts/map-from-myob to link them.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('create-orgs-from-contacts')
  @ApiOperation({ summary: 'Bulk-register MYOB contacts as pending CRM mappings' })
  @ApiBody({ type: MyobCreateOrgsDto })
  @ApiResponse({ status: 200, description: '{ created: number, mappings: [] }' })
  createOrgsFromContacts(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: MyobCreateOrgsDto,
  ) {
    return this.myob.createOrgsFromContacts(actor, dto);
  }

  /**
   * POST /integrations/myob/ignore-tenant
   * Marks a MYOB contact as IGNORED so it no longer appears in unmapped lists.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('ignore-tenant')
  @ApiOperation({ summary: 'Ignore a MYOB contact (hide from unmapped list)' })
  @ApiBody({ type: MyobIgnoreTenantDto })
  @ApiResponse({ status: 200, description: '{ externalId, status: "IGNORED" }' })
  ignoreTenant(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: MyobIgnoreTenantDto,
  ) {
    return this.myob.ignoreTenant(actor, dto);
  }

  /**
   * POST /integrations/myob/restore-tenant
   * Resets a previously IGNORED mapping back to PENDING.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('restore-tenant')
  @ApiOperation({ summary: 'Restore a previously ignored MYOB contact to PENDING' })
  @ApiBody({ type: MyobRestoreTenantDto })
  @ApiResponse({ status: 200, description: '{ externalId, status: "PENDING" }' })
  restoreTenant(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: MyobRestoreTenantDto,
  ) {
    return this.myob.restoreTenant(actor, dto);
  }

  /**
   * GET /integrations/myob/tenant/:tenantId/contacts/unmapped
   * Returns unmapped MYOB contacts (customers + suppliers) for a given external org ID.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('tenant/:tenantId/contacts/unmapped')
  @ApiOperation({ summary: 'List unmapped MYOB contacts for a tenant (external org)' })
  @ApiParam({ name: 'tenantId', description: 'MYOB external org / business ID' })
  @ApiResponse({ status: 200, description: 'Array of unmapped MYOB contact records' })
  getUnmappedContacts(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('tenantId') tenantId: string,
  ) {
    return this.myob.getUnmappedContacts(actor, tenantId);
  }

  /**
   * POST /integrations/myob/contacts/create-from-myob
   * Creates a PENDING ExternalContactMapping for a MYOB contact.
   * Once the CRM record is created externally, call /contacts/map-from-myob to finalize.
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('contacts/create-from-myob')
  @ApiOperation({ summary: 'Register a MYOB contact as a pending CRM mapping' })
  @ApiBody({ type: MyobCreateContactDto })
  @ApiResponse({ status: 200, description: '{ mapping, alreadyMapped }' })
  createContactFromMyob(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: MyobCreateContactDto,
  ) {
    return this.myob.createContactFromMyob(actor, dto);
  }

  /**
   * POST /integrations/myob/contacts/map-from-myob
   * Links an existing MYOB contact to an existing CRM lead (sets status = MAPPED).
   */
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('contacts/map-from-myob')
  @ApiOperation({ summary: 'Link a MYOB contact to an existing CRM lead' })
  @ApiBody({ type: MyobMapContactDto })
  @ApiResponse({ status: 200, description: '{ mapping }' })
  mapContactFromMyob(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: MyobMapContactDto,
  ) {
    return this.myob.mapContactFromMyob(actor, dto);
  }

  @Post('push/contact')
  @ApiBearerAuth('access-token') @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Push contacts to MYOB. Empty body = bulk push all CRM leads; with portalId = single push.' })
  pushContact(@CurrentUser() actor: AuthenticatedUser, @Body() body: {
    portalId?: string; firstName?: string; lastName?: string;
    email?: string; phone?: string; companyName?: string; abn?: string;
  } = {}) {
    if (!body.portalId) {
      return this.push.bulkPushContacts(actor.clientId!);
    }
    if (!body.firstName || !body.lastName)
      throw new BadRequestException('portalId, firstName, lastName required for single-contact push');
    return this.push.pushContact(actor.clientId!, body as Parameters<typeof this.push.pushContact>[1]);
  }

  @Post('push/invoice')
  @ApiBearerAuth('access-token') @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Push invoice to MYOB. portalId, customerUid and lineItems required for single push.' })
  pushInvoice(@CurrentUser() actor: AuthenticatedUser, @Body() body: {
    portalId?: string; customerUid?: string;
    lineItems?: Array<{ description: string; unitPrice: number; quantity: number }>;
    date?: string; invoiceNumber?: string;
  } = {}) {
    if (!body.portalId) {
      return { pushed: 0, failed: 0, errors: [], message: 'Invoice bulk push requires individual portalId. Use the sync button on a specific invoice.' };
    }
    if (!body.customerUid || !body.lineItems?.length)
      throw new BadRequestException('portalId, customerUid, lineItems required');
    return this.push.pushInvoice(actor.clientId!, body as Parameters<typeof this.push.pushInvoice>[1]);
  }

  @Get('sync-logs')
  @ApiBearerAuth('access-token') @Roles(UserRole.USER)
  @ApiOperation({ summary: 'MYOB sync logs' })
  getSyncLogs(@CurrentUser() actor: AuthenticatedUser,
    @Query('entityType') entityType?: string, @Query('status') status?: string,
    @Query('take') take?: string, @Query('skip') skip?: string,
  ) {
    return this.syncLog.findLogs({
      clientId: actor.clientId!, provider: 'MYOB',
      entityType, status, take: take ? +take : 50, skip: skip ? +skip : 0
    });
  }
}
