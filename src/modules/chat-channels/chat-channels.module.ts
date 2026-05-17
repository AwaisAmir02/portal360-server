import { Module } from '@nestjs/common';
import { ChatChannelsController } from './chat-channels.controller';
import { ChatChannelsService } from './chat-channels.service';
import { PrismaModule } from '../../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [ChatChannelsController],
  providers: [ChatChannelsService],
  exports: [ChatChannelsService],
})
export class ChatChannelsModule {}
