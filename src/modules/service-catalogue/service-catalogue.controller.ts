import {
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
  UpdateEngagementServiceDto,
  UpdateServiceCatalogueItemDto,
  UpdateServicePackageDto,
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
  @Patch('items/:id')
  @ApiOperation({ summary: 'Update catalogue item' })
  updateItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateServiceCatalogueItemDto,
  ) {
    return this.service.updateItem(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete('items/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete catalogue item' })
  async deleteItem(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.service.deleteItem(user, id);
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
  @Patch('packages/:id')
  @ApiOperation({ summary: 'Update service package' })
  updatePackage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateServicePackageDto,
  ) {
    return this.service.updatePackage(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete('packages/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete service package' })
  async deletePackage(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.service.deletePackage(user, id);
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

  @Roles(UserRole.USER)
  @Patch('engagements/:id')
  @ApiOperation({ summary: 'Update engagement' })
  updateEngagement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEngagementServiceDto,
  ) {
    return this.service.updateEngagement(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete('engagements/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete engagement' })
  async deleteEngagement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    await this.service.deleteEngagement(user, id);
  }
}
