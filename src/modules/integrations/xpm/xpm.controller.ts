import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Query,
} from '@nestjs/common';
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
import { XpmCallbackDto } from './dto/xpm-callback.dto';
import { UpdateXpmOnboardingDto } from './dto/xpm-onboarding.dto';
import { XpmIntegrationService } from './xpm-integration.service';
import { XpmRepository } from './xpm.repository';
import { XPM_RESOURCE } from './xpm-sync.service';

@ApiTags('Integrations — XPM')
@Controller('integrations/xpm')
export class XpmController {
  constructor(
    private readonly xpm: XpmIntegrationService,
    private readonly repo: XpmRepository,
  ) {}

  // ─── OAuth / Connection ───────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('authorize')
  @ApiOperation({ summary: 'Get XPM OAuth authorization URL (PKCE)' })
  @ApiResponse({ status: 200, description: 'OAuth URL and state token' })
  authorize(@CurrentUser() actor: AuthenticatedUser) {
    return this.xpm.buildAuthorizeResponse(actor);
  }

  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'OAuth redirect from Xero (browser GET)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  callbackGet(
    @Query('code') code?: string,
    @Query('state') state?: string,
  ) {
    if (!code?.trim() || !state?.trim()) {
      throw new BadRequestException('Missing code or state');
    }
    return this.xpm.completeOAuth(code.trim(), state.trim());
  }

  @Public()
  @Post('callback')
  @ApiOperation({ summary: 'OAuth callback JSON (SPA / programmatic flows)' })
  @ApiBody({ type: XpmCallbackDto })
  callbackPost(@Body() dto: XpmCallbackDto) {
    return this.xpm.completeOAuth(dto.code, dto.state, dto.codeVerifier);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Delete('disconnect')
  @ApiOperation({ summary: 'Disconnect XPM and remove stored tokens' })
  disconnect(@CurrentUser() actor: AuthenticatedUser) {
    return this.xpm.disconnect(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('disconnect')
  @ApiOperation({ summary: 'Disconnect XPM (POST alias for clients that avoid DELETE)' })
  disconnectPost(@CurrentUser() actor: AuthenticatedUser) {
    return this.xpm.disconnect(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('status')
  @ApiOperation({ summary: 'XPM connection status' })
  getStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.xpm.getConnectionStatus(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('connection-status')
  @ApiOperation({ summary: 'XPM connection status (alias)' })
  getConnectionStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.xpm.getConnectionStatus(actor);
  }

  // ─── Sync ─────────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('sync')
  @ApiOperation({ summary: 'Trigger full XPM sync (Jobs, Clients, Staff, Tasks, Time)' })
  sync(@CurrentUser() actor: AuthenticatedUser) {
    return this.xpm.triggerSync(actor);
  }

  // ─── Data: Staff ─────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('staff')
  @ApiOperation({ summary: 'List synced XPM staff members' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  getStaff(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    return this.repo.findSyncedPage(
      actor.clientId!,
      XPM_RESOURCE.Staff,
      +page,
      +pageSize,
    );
  }

  // ─── Data: Tasks ─────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('tasks')
  @ApiOperation({ summary: 'List synced XPM task types' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  getTasks(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    return this.repo.findSyncedPage(
      actor.clientId!,
      XPM_RESOURCE.Tasks,
      +page,
      +pageSize,
    );
  }

  // ─── Data: Jobs ──────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('jobs')
  @ApiOperation({ summary: 'List synced XPM jobs' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  getJobs(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    return this.repo.findSyncedPage(
      actor.clientId!,
      XPM_RESOURCE.Jobs,
      +page,
      +pageSize,
    );
  }

  // ─── Data: Clients ───────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('clients')
  @ApiOperation({ summary: 'List synced XPM clients' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  getClients(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    return this.repo.findSyncedPage(
      actor.clientId!,
      XPM_RESOURCE.Clients,
      +page,
      +pageSize,
    );
  }

  // ─── Data: Time Entries ──────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('time')
  @ApiOperation({ summary: 'List synced XPM time entries (last 365 days)' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  getTime(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    return this.repo.findSyncedPage(
      actor.clientId!,
      XPM_RESOURCE.Time,
      +page,
      +pageSize,
    );
  }

  // ─── Onboarding ───────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('onboarding/status')
  @ApiOperation({ summary: 'Get XPM onboarding status' })
  getOnboardingStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.xpm.getOnboardingStatus(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('onboarding/status')
  @ApiOperation({ summary: 'Update XPM onboarding status' })
  @ApiBody({ type: UpdateXpmOnboardingDto })
  updateOnboardingStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateXpmOnboardingDto,
  ) {
    return this.xpm.updateOnboardingStatus(actor, dto);
  }
}
