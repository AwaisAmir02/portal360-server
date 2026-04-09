import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ApproveTaskDto } from './dto/approve-task.dto';
import { ApprovalsService } from './approvals.service';

@ApiTags('Approvals')
@ApiBearerAuth('access-token')
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('client')
  @ApiOperation({ summary: 'Get tasks awaiting client approval' })
  getClientApprovals(@CurrentUser() actor: AuthenticatedUser) {
    return this.approvalsService.getClientApprovals(actor);
  }

  @Roles(UserRole.USER)
  @Get('internal')
  @ApiOperation({ summary: 'Get tasks awaiting internal approval' })
  getInternalApprovals(@CurrentUser() actor: AuthenticatedUser) {
    return this.approvalsService.getInternalApprovals(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch(':id/approve')
  @ApiOperation({ summary: 'Approve or reject a task' })
  approveTask(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ApproveTaskDto,
  ) {
    return this.approvalsService.approveTask(actor, id, dto);
  }
}