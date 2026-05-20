import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateActivityDto } from './dto/create-activity.dto';
import { UpdateActivityDto } from './dto/update-activity.dto';
import { CrmActivitiesV2Service } from './crm-activities-v2.service';

@ApiTags('CRM Activities V2')
@ApiBearerAuth('access-token')
@Controller('crm-activities-v2')
export class CrmActivitiesV2Controller {
  constructor(private readonly service: CrmActivitiesV2Service) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateActivityDto) {
    return this.service.create(user, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('timeline')
  timeline(@CurrentUser() user: AuthenticatedUser, @Query('entityId') entityId: string) {
    return this.service.timeline(user, entityId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('timeline/:id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.service.findOne(user, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateActivityDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.service.remove(user, id);
  }
}
