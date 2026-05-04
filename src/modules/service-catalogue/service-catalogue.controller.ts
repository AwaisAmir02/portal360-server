import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ServiceCatalogueService } from './service-catalogue.service';
import {
  CreateServiceCatalogueItemDto,
  CreateServicePackageDto,
  CreateEngagementServiceDto,
} from './dto/service-catalogue.dto';

@ApiTags('Service Catalogue')
@ApiBearerAuth('access-token')
@Controller('service-catalogue')
export class ServiceCatalogueController {
  constructor(private readonly service: ServiceCatalogueService) {}

  @Roles(UserRole.USER)
  @Get('items')
  @ApiOperation({ summary: 'List all catalogue items' })
  listItems(@CurrentUser() user: AuthenticatedUser) {
    return this.service.listItems(user);
  }

  @Roles(UserRole.USER)
  @Post('items')
  @ApiOperation({ summary: 'Create catalogue item' })
  createItem(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateServiceCatalogueItemDto,
  ) {
    return this.service.createItem(user, dto);
  }

  @Roles(UserRole.USER)
  @Get('packages')
  @ApiOperation({ summary: 'List all service packages' })
  listPackages(@CurrentUser() user: AuthenticatedUser) {
    return this.service.listPackages(user);
  }

  @Roles(UserRole.USER)
  @Post('packages')
  @ApiOperation({ summary: 'Create service package' })
  createPackage(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateServicePackageDto,
  ) {
    return this.service.createPackage(user, dto);
  }

  @Roles(UserRole.USER)
  @Get('engagements')
  @ApiOperation({ summary: 'List all engagements' })
  listEngagements(@CurrentUser() user: AuthenticatedUser) {
    return this.service.listEngagements(user);
  }

  @Roles(UserRole.USER)
  @Post('engagements')
  @ApiOperation({ summary: 'Create engagement' })
  createEngagement(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEngagementServiceDto,
  ) {
    return this.service.createEngagement(user, dto);
  }
}
