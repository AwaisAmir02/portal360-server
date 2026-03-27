import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { WorksheetsController } from './worksheets.controller';
import { WorksheetsService } from './worksheets.service';

@Module({
  imports: [BillingModule],
  controllers: [WorksheetsController],
  providers: [WorksheetsService],
  exports: [WorksheetsService],
})
export class WorksheetsModule {}
