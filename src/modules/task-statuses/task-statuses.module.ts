import { Module } from '@nestjs/common';
import { TaskStatusesController } from './task-statuses.controller';
import { TaskStatusesService } from './task-statuses.service';
import { PrismaService } from '../../prisma/prisma.service';

@Module({
  controllers: [TaskStatusesController],
  providers: [TaskStatusesService, PrismaService],
  exports: [TaskStatusesService],
})
export class TaskStatusesModule {}
