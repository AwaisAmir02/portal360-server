import { Module } from '@nestjs/common';
import { BroadcastController } from './broadcast.controller';
import { BroadcastService } from './broadcast.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { EmailCenterModule } from '../email-center/email-center.module';

@Module({
  imports: [PrismaModule, EmailCenterModule],
  controllers: [BroadcastController],
  providers: [BroadcastService],
  exports: [BroadcastService],
})
export class BroadcastModule {}
