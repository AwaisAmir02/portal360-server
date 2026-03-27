import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { DashboardService } from './dashboard.service';
import { DashboardOverviewQueryDto } from './dto/dashboard-overview-query.dto';

@ApiTags('Dashboard')
@ApiBearerAuth('access-token')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('overview')
  @ApiOperation({
    summary: 'Tenant dashboard snapshot',
    description:
      'Task + worksheet aggregates. Use **`metrics=full`** for priority split, overdue / 7-day due, 7-day create/complete trends, communication file totals, unread notifications, integration connection count, team size. CRM hidden for **CLIENT_PORTAL**. After mutations, clients may receive Socket.IO `dashboard:stats_updated` on `/notifications`.',
  })
  @ApiResponse({ status: 200, description: 'Overview payload' })
  overview(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DashboardOverviewQueryDto,
  ) {
    return this.dashboardService.getOverview(user, query);
  }
}
