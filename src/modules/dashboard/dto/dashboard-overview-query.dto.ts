import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';

export class DashboardOverviewQueryDto {
  @ApiPropertyOptional({
    enum: ['all', 'daily', 'weekly', 'monthly'],
    description:
      'Optional window for `recentTasks` (default all-time for main task totals).',
  })
  @IsOptional()
  @IsString()
  @IsIn(['all', 'daily', 'weekly', 'monthly'])
  range?: 'all' | 'daily' | 'weekly' | 'monthly';

  @ApiPropertyOptional({
    enum: ['standard', 'full'],
    description:
      '`full` adds priority breakdown, overdue, 7-day due window, 7-day trends, communication + notification + integration counts.',
  })
  @IsOptional()
  @IsString()
  @IsIn(['standard', 'full'])
  metrics?: 'standard' | 'full';
}
