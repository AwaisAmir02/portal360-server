import { Body, Controller, Get, Param, Post, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { VoteApprovalDto, CancelApprovalDto, TransitionTaskStatusDto } from './dto/approval.dto';
import { ApprovalsService } from './approvals.service';

@ApiTags('Approvals')
@ApiBearerAuth('access-token')
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Roles(UserRole.USER)
  @Get('internal')
  @ApiOperation({ summary: 'Pending internal-approval requests for the actor' })
  getInternalApprovals(@CurrentUser() actor: AuthenticatedUser) {
    return this.approvalsService.getInternalApprovals(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('client')
  @ApiOperation({ summary: 'Pending client-approval requests for the actor' })
  getClientApprovals(@CurrentUser() actor: AuthenticatedUser) {
    return this.approvalsService.getClientApprovals(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get(':requestId')
  @ApiOperation({ summary: 'Full request detail' })
  getRequest(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('requestId') requestId: string,
  ) {
    return this.approvalsService.getRequest(actor, requestId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':requestId/vote')
  @ApiOperation({ summary: 'Cast a vote on an approval request' })
  vote(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('requestId') requestId: string,
    @Body() dto: VoteApprovalDto,
  ) {
    return this.approvalsService.vote(actor, requestId, dto);
  }

  @Roles(UserRole.USER)
  @Post(':requestId/cancel')
  @ApiOperation({ summary: 'Admin cancel a pending request' })
  cancel(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('requestId') requestId: string,
    @Body() dto: CancelApprovalDto,
  ) {
    return this.approvalsService.cancel(actor, requestId, dto);
  }

  @Roles(UserRole.USER)
  @Post(':requestId/remind')
  @ApiOperation({ summary: 'Force-send chase emails to pending approvers' })
  remind(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('requestId') requestId: string,
  ) {
    return this.approvalsService.remind(actor, requestId);
  }

  @Roles(UserRole.USER)
  @Patch('tasks/:taskId/status')
  @ApiOperation({ summary: 'Transition a task to a custom status (creates approval requests if needed)' })
  transitionStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('taskId') taskId: string,
    @Body() dto: TransitionTaskStatusDto,
  ) {
    return this.approvalsService.transitionStatus(actor, taskId, dto);
  }
}
