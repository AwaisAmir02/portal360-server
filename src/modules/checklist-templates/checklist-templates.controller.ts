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
import { ChecklistTemplatesService } from './checklist-templates.service';
import { CreateChecklistTemplateDto } from './dto/create-checklist-template.dto';
import { UpdateChecklistTemplateDto } from './dto/update-checklist-template.dto';

@ApiTags('Checklist templates')
@ApiBearerAuth('access-token')
@Controller('checklist-templates')
export class ChecklistTemplatesController {
  constructor(private readonly service: ChecklistTemplatesService) {}

  @Roles(UserRole.USER)
  @Get()
  @ApiOperation({ summary: 'List checklist templates for this workspace' })
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.list(actor);
  }

  @Roles(UserRole.USER)
  @Post()
  @ApiOperation({ summary: 'Create checklist template' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateChecklistTemplateDto,
  ) {
    return this.service.create(actor, dto);
  }

  @Roles(UserRole.USER)
  @Patch(':id')
  @ApiOperation({ summary: 'Update checklist template' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateChecklistTemplateDto,
  ) {
    return this.service.update(actor, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete checklist template' })
  remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.service.remove(actor, id);
  }
}
