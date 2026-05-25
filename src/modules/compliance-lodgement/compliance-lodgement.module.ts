import { Module } from '@nestjs/common';
import { ComplianceLodgementController } from './compliance-lodgement.controller';
import { ComplianceLodgementService } from './compliance-lodgement.service';

@Module({
  controllers: [ComplianceLodgementController],
  providers: [ComplianceLodgementService],
  exports: [ComplianceLodgementService],
})
export class ComplianceLodgementModule {}
