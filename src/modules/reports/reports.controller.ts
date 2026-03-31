import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { DashboardOverviewQueryDto } from '../dashboard/dto/dashboard-overview-query.dto';

@ApiTags('Reports')
@ApiBearerAuth('access-token')
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly prisma: PrismaService,
  ) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('snapshot')
  @ApiOperation({
    summary: 'Exportable tenant snapshot for reporting',
    description:
      'Wraps dashboard overview (same rules as GET /dashboard/overview) with client label and timestamp for CSV/JSON exports.',
  })
  async snapshot(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DashboardOverviewQueryDto,
  ) {
    const overview = await this.dashboard.getOverview(user, query);
    const client = user.clientId
      ? await this.prisma.client.findUnique({
          where: { id: user.clientId },
          select: { id: true, name: true, slug: true },
        })
      : null;
    return {
      generatedAt: new Date().toISOString(),
      client,
      overview,
    };
  }
}
