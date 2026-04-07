import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateTaskTemplateDto } from './dto/create-task-template.dto';
import { UpdateTaskTemplateDto } from './dto/update-task-template.dto';
import { TaskTemplatesService } from './task-templates.service';

@ApiTags('Task templates')
@ApiBearerAuth('access-token')
@Controller('task-templates')
export class TaskTemplatesController {
  constructor(private readonly service: TaskTemplatesService) {}

  @Roles(UserRole.USER)
  @Get()
  @ApiOperation({ summary: 'List task templates for this workspace' })
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.list(actor);
  }

  @Roles(UserRole.USER)
  @Post()
  @ApiOperation({ summary: 'Create task template' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateTaskTemplateDto,
  ) {
    return this.service.create(actor, dto);
  }

  @Roles(UserRole.USER)
  @Patch(':id')
  @ApiOperation({ summary: 'Update task template' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskTemplateDto,
  ) {
    return this.service.update(actor, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete task template' })
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.service.remove(actor, id);
  }
}
