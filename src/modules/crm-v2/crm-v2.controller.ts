import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateAddClientWizardDto } from './dto/create-add-client-wizard.dto';
import { CreateEntityFromXeroSyncedContactDto } from './dto/create-entity-from-xero-synced-contact.dto';
import { CreateCrmV2ContactDto } from './dto/create-crm-v2-contact.dto';
import { ListCrmV2EntitiesDto } from './dto/list-crm-v2-entities.dto';
import { UpdateCrmV2ContactDto } from './dto/update-crm-v2-contact.dto';
import { UpdateCrmV2EntityDto } from './dto/update-crm-v2-entity.dto';
import { CrmV2Service } from './crm-v2.service';

@ApiTags('CRM V2')
@ApiBearerAuth('access-token')
@Controller('crm-v2')
export class CrmV2Controller {
  constructor(private readonly crmV2Service: CrmV2Service) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('entities/add-client-wizard')
  createEntityWizard(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAddClientWizardDto,
  ) {
    return this.crmV2Service.addClientWizard(user, dto);
  }

  @Roles(UserRole.USER)
  @Post('entities/from-xero-synced-contact')
  createEntityFromXeroSyncedContact(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEntityFromXeroSyncedContactDto,
  ) {
    return this.crmV2Service.createEntityFromXeroSyncedContact(user, dto);
  }

  @Roles(UserRole.USER)
  @Get('contacts/directory')
  listDirectoryContacts(@CurrentUser() user: AuthenticatedUser) {
    return this.crmV2Service.listDirectoryContacts(user);
  }

  @Roles(UserRole.USER)
  @Post('contacts')
  createStandaloneContact(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateCrmV2ContactDto) {
    return this.crmV2Service.createStandaloneContact(user, dto);
  }

  @Roles(UserRole.USER)
  @Get('contacts/:contactId/profile')
  contactProfile(@CurrentUser() user: AuthenticatedUser, @Param('contactId') contactId: string) {
    return this.crmV2Service.getContactProfile(user, contactId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('entities')
  listEntities(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListCrmV2EntitiesDto,
  ) {
    return this.crmV2Service.listEntities(user, query);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('entities/hierarchy')
  hierarchy(@CurrentUser() user: AuthenticatedUser) {
    return this.crmV2Service.getHierarchy(user);
  }

  @Roles(UserRole.USER)
  @Get('entities/:id/billing-summary')
  billingSummary(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.crmV2Service.getEntityBillingSummary(user, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('entities/:id/detail')
  detail(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.crmV2Service.getEntityDetail(user, id);
  }

  @Roles(UserRole.USER)
  @Post('entities/:id/contacts')
  addEntityContact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateCrmV2ContactDto,
  ) {
    return this.crmV2Service.addEntityContact(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Patch('contacts/:id')
  updateContact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrmV2ContactDto,
  ) {
    return this.crmV2Service.updateContact(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Post('contacts/:id/sync-portal-login')
  syncPortalLogin(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.crmV2Service.syncPortalLoginFromContact(user, id);
  }

  @Roles(UserRole.USER)
  @Patch('entities/:id')
  updateEntity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrmV2EntityDto,
  ) {
    return this.crmV2Service.updateEntity(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete('entities/:id')
  removeEntity(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.crmV2Service.removeEntity(user, id);
  }

  @Roles(UserRole.USER)
  @Delete('contacts/:id')
  removeContact(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.crmV2Service.removeContact(user, id);
  }

  @Roles(UserRole.USER)
  @Post('entities/:id/ownerships')
  addOwnership(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') entityId: string,
    @Body() body: { ownerType: string; ownerContactId?: string; ownerEntityId?: string; percentage?: number; shares?: number; shareClass?: string },
  ) {
    return this.crmV2Service.addOwnership(user, entityId, body);
  }

  @Roles(UserRole.USER)
  @Delete('ownerships/:id')
  removeOwnership(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.crmV2Service.removeOwnership(user, id);
  }

  @Roles(UserRole.USER)
  @Post('leads/:id/convert-to-client')
  convertLeadToClient(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.crmV2Service.convertLeadToClient(user, id);
  }

  @Roles(UserRole.USER)
  @Get('abn-lookup/:abn')
  abnLookup(@CurrentUser() user: AuthenticatedUser, @Param('abn') abn: string) {
    return this.crmV2Service.abnLookup(user, abn);
  }
}
