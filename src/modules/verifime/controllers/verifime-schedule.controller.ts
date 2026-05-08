import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { VerifimeScheduleService } from '../services/verifime-schedule.service';
import { UpsertScheduleDto, ListSchedulesQueryDto } from '../dto/schedule.dto';
import { RunCheckDto, ListResultsQueryDto } from '../dto/run-check.dto';

@ApiTags('VerifiMe — Schedule')
@ApiBearerAuth('access-token')
@Roles(UserRole.USER)
@Controller('verifime/schedule')
export class VerifimeScheduleController {
  constructor(private readonly scheduleService: VerifimeScheduleService) {}

  @Get()
  @ApiOperation({ summary: 'List all client schedules (paginated)' })
  listSchedules(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListSchedulesQueryDto,
  ) {
    return this.scheduleService.listSchedules(actor, query);
  }

  @Get('org-checks/:crmEntityId')
  @ApiOperation({ summary: 'Get grouped checks (favorites / recommended / others) for a client' })
  getOrgChecks(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('crmEntityId') crmEntityId: string,
  ) {
    return this.scheduleService.getOrgChecks(actor, crmEntityId);
  }

  @Get(':crmEntityId')
  @ApiOperation({ summary: 'Get schedule for a specific CRM entity' })
  getSchedule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('crmEntityId') crmEntityId: string,
  ) {
    return this.scheduleService.getSchedule(actor, crmEntityId);
  }

  @Post(':crmEntityId')
  @ApiOperation({ summary: 'Create or update schedule for a CRM entity' })
  upsertSchedule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('crmEntityId') crmEntityId: string,
    @Body() dto: UpsertScheduleDto,
  ) {
    return this.scheduleService.upsertSchedule(actor, crmEntityId, dto);
  }

  @Post(':crmEntityId/run-check')
  @ApiOperation({ summary: 'Run a verification check for a CRM entity (charges Stripe first)' })
  runCheck(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('crmEntityId') crmEntityId: string,
    @Body() dto: RunCheckDto,
  ) {
    return this.scheduleService.runCheck(actor, crmEntityId, dto);
  }

  @Post(':crmEntityId/confirm-check')
  @ApiOperation({ summary: 'Confirm pending verification check (clears pending_confirmation state)' })
  confirmCheck(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('crmEntityId') crmEntityId: string,
    @Body() dto: RunCheckDto,
  ) {
    return this.scheduleService.confirmCheck(actor, crmEntityId, dto);
  }

  @Get(':crmEntityId/results')
  @ApiOperation({ summary: 'List check results for a CRM entity (paginated)' })
  listResults(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('crmEntityId') crmEntityId: string,
    @Query() query: ListResultsQueryDto,
  ) {
    return this.scheduleService.listResults(actor, crmEntityId, query);
  }

  @Get(':crmEntityId/results/:resultId')
  @ApiOperation({ summary: 'Get full check result detail' })
  getResult(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('crmEntityId') crmEntityId: string,
    @Param('resultId') resultId: string,
  ) {
    return this.scheduleService.getResult(actor, crmEntityId, resultId);
  }
}
