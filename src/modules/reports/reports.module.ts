import { Module } from '@nestjs/common';
import { DashboardModule } from '../dashboard/dashboard.module';
import { ReportsController } from './reports.controller';

@Module({
  imports: [DashboardModule],
  controllers: [ReportsController],
})
export class ReportsModule {}
