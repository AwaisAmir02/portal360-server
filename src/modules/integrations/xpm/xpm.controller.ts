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
import { XpmCallbackDto } from './dto/xpm-callback.dto';
import { UpdateXpmOnboardingDto } from './dto/xpm-onboarding.dto';
import { XpmIntegrationService } from './xpm-integration.service';
import { XpmRepository } from './xpm.repository';
import { XPM_RESOURCE } from './xpm-sync.service';
import { XpmPushService } from './xpm-push.service';
import { XpmGroupsService } from './xpm-groups.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { handleOAuthBrowserCallback } from '../oauth-browser-redirect.handler';

@ApiTags('Integrations — XPM')
@Controller('integrations/xpm')
export class XpmController {
  constructor(
    private readonly xpm: XpmIntegrationService,
    private readonly repo: XpmRepository,
    private readonly push: XpmPushService,
    private readonly groups: XpmGroupsService,
    private readonly syncLogSvc: IntegrationSyncLogService,
  ) { }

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
  @ApiOperation({ summary: 'OAuth redirect from Xero/XPM (browser GET)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  callbackGet(
    @Res({ passthrough: false }) res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
  ) {
    return handleOAuthBrowserCallback(
      res,
      'XPM',
      { code, state },
      () => this.xpm.completeOAuth(code!.trim(), state!.trim()),
    );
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

  // ─── Push: Client (Portal360 → XPM) ─────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/client')
  @ApiOperation({ summary: 'Push Portal360 clients to XPM. Empty body = bulk push all CRM leads; with portalId = single push.' })
  @ApiResponse({ status: 200, description: '{ xpmId: string } | { pushed, failed, errors }' })
  pushClient(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: {
      portalId?: string;
      name?: string;
      email?: string;
      phone?: string;
      address?: string;
      city?: string;
      country?: string;
      taxNumber?: string;
      groupId?: string;
    } = {},
  ) {
    if (!body.portalId) {
      return this.push.bulkPushClients(actor.clientId!);
    }
    if (!body.name) throw new BadRequestException('name is required for single-client push');
    return this.push.pushClient(actor.clientId!, body as Parameters<typeof this.push.pushClient>[1]);
  }

  // ─── Push: Job (Portal360 → XPM) ─────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/job')
  @ApiOperation({ summary: 'Push a Portal360 task/job to XPM. portalId and name required for single push.' })
  pushJob(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: {
      portalId?: string;
      name?: string;
      description?: string;
      clientXpmId?: string;
      managerXpmId?: string;
      partnerXpmId?: string;
      startDate?: string;
      dueDate?: string;
      status?: string;
      budget?: number;
    } = {},
  ) {
    if (!body.portalId) {
      return { pushed: 0, failed: 0, errors: [], message: 'Job bulk push requires individual portalId. Use the sync button on a specific job.' };
    }
    if (!body.name) throw new BadRequestException('name is required for single-job push');
    return this.push.pushJob(actor.clientId!, body as Parameters<typeof this.push.pushJob>[1]);
  }

  // ─── Push: Staff (Portal360 → XPM) ───────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/staff')
  @ApiOperation({ summary: 'Push Portal360 staff to XPM. Empty body = bulk push all workspace users; with portalId = single push.' })
  pushStaff(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: {
      portalId?: string;
      firstName?: string;
      lastName?: string;
      email?: string;
      phone?: string;
      isPartner?: boolean;
      isManager?: boolean;
    } = {},
  ) {
    if (!body.portalId) {
      return this.push.bulkPushStaff(actor.clientId!);
    }
    if (!body.firstName || !body.lastName) {
      throw new BadRequestException('portalId, firstName and lastName are required');
    }
    return this.push.pushStaff(actor.clientId!, body as Parameters<typeof this.push.pushStaff>[1]);
  }

  // ─── Push: Task type (Portal360 → XPM) ───────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/task')
  @ApiOperation({ summary: 'Push a Portal360 task type to XPM. portalId and name required for single push.' })
  pushTask(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: {
      portalId?: string;
      name?: string;
      description?: string;
      chargeableRate?: number;
    } = {},
  ) {
    if (!body.portalId) {
      return { pushed: 0, failed: 0, errors: [], message: 'Task bulk push requires individual portalId. Use the sync button on a specific task type.' };
    }
    if (!body.name) throw new BadRequestException('name is required for single-task push');
    return this.push.pushTask(actor.clientId!, body as Parameters<typeof this.push.pushTask>[1]);
  }

  // ─── Push: Timesheet (Portal360 → XPM) ───────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('push/timesheet')
  @ApiOperation({ summary: 'Push a timesheet entry to XPM. All fields required for single push.' })
  pushTimesheet(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: {
      portalId?: string;
      jobXpmId?: string;
      staffXpmId?: string;
      taskXpmId?: string;
      date?: string;
      units?: number;
      description?: string;
    } = {},
  ) {
    if (!body.portalId) {
      return { pushed: 0, failed: 0, errors: [], message: 'Timesheet bulk push requires individual portalId. Use the sync button on a specific timesheet.' };
    }
    if (!body.jobXpmId || !body.staffXpmId || !body.date || body.units == null) {
      throw new BadRequestException('portalId, jobXpmId, staffXpmId, date and units are required');
    }
    return this.push.pushTimesheet(actor.clientId!, body as Parameters<typeof this.push.pushTimesheet>[1]);
  }

  // ─── Groups: Fetch (XPM → Portal360) ─────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('groups/sync')
  @ApiOperation({ summary: 'Fetch all groups from XPM and store in Portal360 (inbound)' })
  syncGroups(@CurrentUser() actor: AuthenticatedUser) {
    return this.groups.fetchAllGroups(actor.clientId!);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('groups')
  async getGroups(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('type') type: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    const typeMap: Record<string, string> = {
      client: 'ClientGroups',
      staff: 'StaffGroups',
      task: 'TaskGroups',
      job: 'JobGroups',
    };

    const resourceType = typeMap[type?.toLowerCase()];
    if (!resourceType) {
      throw new BadRequestException('type must be client, staff, or task');
    }

    const result = await this.repo.findSyncedPage(actor.clientId!, resourceType, 1, 200);
    return result.data;
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('groups')
  @ApiOperation({ summary: 'Create a group in XPM (outbound)' })
  createGroup(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: { name: string; type: 'Client' | 'Staff' | 'Job' },
  ) {
    if (!body.name || !body.type) throw new BadRequestException('name and type are required');
    return this.groups.pushGroup(actor.clientId!, body);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('groups/:xpmGroupId')
  @ApiOperation({ summary: 'Update a group in XPM (outbound)' })
  @ApiParam({ name: 'xpmGroupId', description: 'XPM group UUID' })
  updateGroup(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('xpmGroupId') xpmGroupId: string,
    @Body() body: { name: string; type: 'Client' | 'Staff' | 'Job' },
  ) {
    if (!body.name || !body.type) throw new BadRequestException('name and type are required');
    return this.groups.updateGroup(actor.clientId!, xpmGroupId, body);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Delete('groups/:type/:xpmGroupId')
  @ApiOperation({ summary: 'Delete a group from XPM (outbound)' })
  @ApiParam({ name: 'type', enum: ['Client', 'Staff', 'Job'] })
  @ApiParam({ name: 'xpmGroupId', description: 'XPM group UUID' })
  deleteGroup(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('type') type: string,
    @Param('xpmGroupId') xpmGroupId: string,
  ) {
    const validTypes = ['Client', 'Staff', 'Job'];
    if (!validTypes.includes(type)) throw new BadRequestException('type must be Client, Staff or Job');
    return this.groups.deleteGroup(actor.clientId!, xpmGroupId, type as 'Client' | 'Staff' | 'Job');
  }

  // ─── Sync Logs ────────────────────────────────────────────────────────────────

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('sync-logs')
  @ApiOperation({ summary: 'Get XPM sync logs for the current client' })
  @ApiQuery({ name: 'entityType', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'syncDirection', required: false })
  @ApiQuery({ name: 'take', required: false, type: Number })
  @ApiQuery({ name: 'skip', required: false, type: Number })
  getSyncLogs(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('entityType') entityType?: string,
    @Query('status') status?: string,
    @Query('syncDirection') syncDirection?: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
  ) {
    return this.syncLogSvc.findLogs({
      clientId: actor.clientId!,
      provider: 'XPM',
      entityType,
      status,
      syncDirection,
      take: take ? +take : 50,
      skip: skip ? +skip : 0,
    });
  }
}
