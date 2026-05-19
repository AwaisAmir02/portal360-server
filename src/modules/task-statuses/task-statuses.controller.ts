import { Controller, Get, Post, Put, Delete, Patch, Param, Body, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { TaskStatusesService } from './task-statuses.service';
import { CreateTaskStatusDto, UpdateTaskStatusDto, ReorderTaskStatusesDto } from './dto/task-status.dto';

@UseGuards(JwtAuthGuard)
@Controller('task-statuses')
export class TaskStatusesController {
  constructor(private readonly service: TaskStatusesService) {}

  @Get()
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.list(actor);
  }

  @Post('seed')
  seed(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.seed(actor);
  }

  @Post()
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateTaskStatusDto) {
    return this.service.create(actor, dto);
  }

  @Put(':id')
  update(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateTaskStatusDto) {
    return this.service.update(actor, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.service.remove(actor, id);
  }

  @Patch('reorder')
  reorder(@CurrentUser() actor: AuthenticatedUser, @Body() dto: ReorderTaskStatusesDto) {
    return this.service.reorder(actor, dto);
  }
}
