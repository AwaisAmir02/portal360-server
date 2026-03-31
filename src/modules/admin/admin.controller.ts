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
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminService } from './admin.service';
import { CreateAddonDto } from './dto/create-addon.dto';
import { CreatePlanDto } from './dto/create-plan.dto';
import { UpsertCmsContentDto } from './dto/upsert-cms-content.dto';
import { UpdateAddonDto } from './dto/update-addon.dto';
import { UpdatePlanDto } from './dto/update-plan.dto';
import { TestNotificationsDto } from './dto/test-notifications.dto';

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('clients')
  @ApiOperation({ summary: 'List all clients (ADMIN)' })
  clients() {
    return this.adminService.listClients();
  }

  @Get('users')
  @ApiOperation({ summary: 'List all users (ADMIN)' })
  users() {
    return this.adminService.listUsers();
  }

  @Post('notifications/test-broadcast')
  @ApiOperation({
    summary: 'Send test notifications to every active user (ADMIN)',
    description:
      'Publishes 5–10 Socket.IO `notification` events per user for in-app bell / OS notification testing.',
  })
  testNotifications(@Body() dto: TestNotificationsDto) {
    return this.adminService.sendTestNotificationsToAllUsers(dto.countPerUser);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Platform dashboard analytics' })
  dashboard() {
    return this.adminService.dashboard();
  }

  @Get('revenue')
  @ApiOperation({ summary: 'Revenue analytics' })
  revenue() {
    return this.adminService.revenue();
  }

  @Get('subscriptions')
  @ApiOperation({ summary: 'List subscriptions (ADMIN)' })
  subscriptions() {
    return this.adminService.listSubscriptions();
  }

  @Get('plans')
  plans() {
    return this.adminService.listPlans();
  }

  @Post('plans')
  createPlan(@Body() dto: CreatePlanDto) {
    return this.adminService.createPlan(dto);
  }

  @Patch('plans/:id')
  updatePlan(@Param('id') id: string, @Body() dto: UpdatePlanDto) {
    return this.adminService.updatePlan(id, dto);
  }

  @Delete('plans/:id')
  deletePlan(@Param('id') id: string) {
    return this.adminService.deletePlan(id);
  }

  @Get('addons')
  addons() {
    return this.adminService.listAddons();
  }

  @Post('addons')
  createAddon(@Body() dto: CreateAddonDto) {
    return this.adminService.createAddon(dto);
  }

  @Patch('addons/:id')
  updateAddon(@Param('id') id: string, @Body() dto: UpdateAddonDto) {
    return this.adminService.updateAddon(id, dto);
  }

  @Delete('addons/:id')
  deleteAddon(@Param('id') id: string) {
    return this.adminService.deleteAddon(id);
  }

  @Get('cms')
  @ApiOperation({ summary: 'List CMS content' })
  listCms() {
    return this.adminService.listCmsContents();
  }

  @Post('cms')
  @ApiOperation({ summary: 'Create or update CMS content by key' })
  upsertCms(@Body() dto: UpsertCmsContentDto) {
    return this.adminService.upsertCmsContent(dto);
  }

  @Delete('cms/:id')
  @ApiOperation({ summary: 'Delete CMS content' })
  deleteCms(@Param('id') id: string) {
    return this.adminService.deleteCmsContent(id);
  }
}
