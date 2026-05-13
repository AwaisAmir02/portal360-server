import { Module } from '@nestjs/common';
import { LodgementsController } from './lodgements.controller';
import { LodgementsService } from './lodgements.service';

@Module({
  controllers: [LodgementsController],
  providers: [LodgementsService],
  exports: [LodgementsService],
})
export class LodgementsModule {}
