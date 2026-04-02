import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateActivityDto } from './dto/create-activity.dto';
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
}
