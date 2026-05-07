import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString, IsIn } from 'class-validator';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { TaskBillingService } from './task-billing.service';

class BillingTimeActionDto {
  @IsString()
  @IsIn(['end'])
  action!: 'end';

  @IsString()
  taskId!: string;
}

@ApiTags('Task Billing')
@ApiBearerAuth('access-token')
@Controller('V2/billing')
export class TaskBillingController {
  constructor(private readonly taskBillingService: TaskBillingService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('time')
  @ApiOperation({ summary: 'Finalize task billing (end time tracking)' })
  async finalizeTaskBilling(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BillingTimeActionDto,
  ) {
    return this.taskBillingService.finalizeTaskBilling(user, dto.taskId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('summary/:taskId')
  @ApiOperation({ summary: 'Get billing summary for a task' })
  async getBillingSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Param('taskId') taskId: string,
  ) {
    return this.taskBillingService.getBillingSummary(user, taskId);
  }
}
