import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateAddClientWizardDto } from './dto/create-add-client-wizard.dto';
import { CreateCrmClientRecordDto } from './dto/create-crm-client-record.dto';
import { CreateEntityFromXeroSyncedContactDto } from './dto/create-entity-from-xero-synced-contact.dto';
import { CreateEntityFromMyobSyncedContactDto } from './dto/create-entity-from-myob-synced-contact.dto';
import { CreateEntityFromQuickbooksSyncedContactDto } from './dto/create-entity-from-quickbooks-synced-contact.dto';
import { CreateCrmV2ContactDto } from './dto/create-crm-v2-contact.dto';
import { ListCrmV2EntitiesDto } from './dto/list-crm-v2-entities.dto';
import { SendCrmClientRecordInviteDto } from './dto/send-crm-client-record-invite.dto';
import { SendCrmEntityInviteDto } from './dto/send-crm-entity-invite.dto';
import { UpdateCrmV2ContactDto } from './dto/update-crm-v2-contact.dto';
import { UpdateCrmClientRecordDto } from './dto/update-crm-client-record.dto';
import { UpdateCrmV2EntityDto } from './dto/update-crm-v2-entity.dto';
import { CrmV2Service } from './crm-v2.service';

@ApiTags('CRM V2')
@ApiBearerAuth('access-token')
@Controller('crm-v2')
export class CrmV2Controller {
  constructor(private readonly crmV2Service: CrmV2Service) {}

  // ── Client records (group/household) ───────────────────────────────────────
  @Roles(UserRole.USER)
  @Post('client-records')
  createClientRecord(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateCrmClientRecordDto) {
    return this.crmV2Service.createClientRecord(user, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('client-records')
  listClientRecords(@CurrentUser() user: AuthenticatedUser) {
    return this.crmV2Service.listClientRecords(user);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('client-records/:id')
  getClientRecord(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.crmV2Service.getClientRecord(user, id);
  }

  @Roles(UserRole.USER)
  @Patch('client-records/:id')
  updateClientRecord(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrmClientRecordDto,
  ) {
    return this.crmV2Service.updateClientRecord(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Post('client-records/:id/linked-entities')
  linkClientRecordEntity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { entityId: string },
  ) {
    return this.crmV2Service.linkClientRecordEntity(user, id, body.entityId);
  }

  @Roles(UserRole.USER)
  @Delete('client-records/:id/linked-entities/:entityId')
  unlinkClientRecordEntity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('entityId') entityId: string,
  ) {
    return this.crmV2Service.unlinkClientRecordEntity(user, id, entityId);
  }

  @Roles(UserRole.USER)
  @Post('client-records/:id/linked-contacts')
  linkClientRecordContact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { contactId: string; allowedEntityIds?: string[] },
  ) {
    return this.crmV2Service.linkClientRecordContact(user, id, body.contactId, body.allowedEntityIds);
  }

  @Roles(UserRole.USER)
  @Delete('client-records/:id/linked-contacts/:contactId')
  unlinkClientRecordContact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('contactId') contactId: string,
  ) {
    return this.crmV2Service.unlinkClientRecordContact(user, id, contactId);
  }

  @Roles(UserRole.USER)
  @Post('client-record-invites')
  sendClientRecordInvite(@CurrentUser() user: AuthenticatedUser, @Body() dto: SendCrmClientRecordInviteDto) {
    return this.crmV2Service.sendClientRecordInvite(user, dto);
  }

  @Public()
  @Get('client-record-invites/:token')
  getClientRecordInvite(@Param('token') token: string) {
    return this.crmV2Service.getClientRecordInvite(token);
  }

  @Public()
  @Post('client-record-invites/:token/submit')
  submitClientRecordInvite(@Param('token') token: string, @Body() dto: CreateCrmClientRecordDto) {
    return this.crmV2Service.submitClientRecordInvite(token, dto);
  }

  @Roles(UserRole.USER)
  @Post('entity-invites')
  sendEntityInvite(@CurrentUser() user: AuthenticatedUser, @Body() dto: SendCrmEntityInviteDto) {
    return this.crmV2Service.sendEntityInvite(user, dto);
  }

  @Public()
  @Get('entity-invites/:token')
  getEntityInvite(@Param('token') token: string) {
    return this.crmV2Service.getEntityInvite(token);
  }

  @Public()
  @Post('entity-invites/:token/submit')
  submitEntityInvite(@Param('token') token: string, @Body() dto: CreateAddClientWizardDto) {
    return this.crmV2Service.submitEntityInvite(token, dto);
  }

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
  @Post('entities/from-myob-synced-contact')
  createEntityFromMyobSyncedContact(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEntityFromMyobSyncedContactDto,
  ) {
    return this.crmV2Service.createEntityFromMyobSyncedContact(user, dto);
  }

  @Roles(UserRole.USER)
  @Post('entities/from-quickbooks-synced-contact')
  createEntityFromQuickbooksSyncedContact(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEntityFromQuickbooksSyncedContactDto,
  ) {
    return this.crmV2Service.createEntityFromQuickbooksSyncedContact(user, dto);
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
  @Post('entities/:id/image/upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 20_000_000 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload entity image to secure storage' })
  uploadEntityImage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.crmV2Service.uploadEntityImage(user, id, file);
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

  // ── Field history (who-changed-what) ──────────────────────────────────────
  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('entities/:id/field-history')
  @ApiOperation({
    summary:
      'Field-level edit history for an entity. CLIENT_PORTAL must be allow-listed for the entity.',
  })
  listEntityFieldHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.crmV2Service.listEntityFieldHistory(user, id);
  }

  @Roles(UserRole.USER)
  @Get('contacts/:id/field-history')
  @ApiOperation({ summary: 'Field-level edit history for a contact (tenant staff only).' })
  listContactFieldHistory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.crmV2Service.listContactFieldHistory(user, id);
  }

  // ── Client-portal self-service ────────────────────────────────────────────
  @Roles(UserRole.CLIENT)
  @Get('me')
  @ApiOperation({ summary: 'CLIENT_PORTAL: my own contact record' })
  getMyPortalContact(@CurrentUser() user: AuthenticatedUser) {
    return this.crmV2Service.getMyPortalContact(user);
  }

  @Roles(UserRole.CLIENT)
  @Patch('me')
  @ApiOperation({
    summary:
      'CLIENT_PORTAL: update my own contact (first name, last name, phone). Logged as actorKind=CLIENT_PORTAL.',
  })
  updateMyPortalContact(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: { firstName?: string; lastName?: string; phone?: string },
  ) {
    return this.crmV2Service.updateMyPortalContact(user, dto);
  }
}
