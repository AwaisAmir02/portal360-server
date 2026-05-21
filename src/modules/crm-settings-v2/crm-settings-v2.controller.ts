import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateCustomFieldV2Dto } from './dto/create-custom-field.dto';
import { CreateSavedFilterV2Dto } from './dto/create-saved-filter.dto';
import { RevealProtectedFieldDto } from './dto/reveal-protected-field.dto';
import { UpsertFieldProtectionPolicyDto } from './dto/upsert-field-protection-policy.dto';
import { CrmSettingsV2Service } from './crm-settings-v2.service';

@ApiTags('CRM Settings V2')
@ApiBearerAuth('access-token')
@Controller('crm-settings-v2')
export class CrmSettingsV2Controller {
  constructor(private readonly service: CrmSettingsV2Service) { }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('custom-fields')
  listCustomFields(@CurrentUser() user: AuthenticatedUser) {
    return this.service.listCustomFields(user);
  }

  @Roles(UserRole.USER)
  @Post('custom-fields')
  createCustomField(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCustomFieldV2Dto,
  ) {
    return this.service.createCustomField(user, dto);
  }

  @Roles(UserRole.USER)
  @Delete('custom-fields/:id')
  deleteCustomField(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.service.deleteCustomField(user, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('hub-preferences')
  hubPreferences(@CurrentUser() user: AuthenticatedUser) {
    return this.service.getHubPreferences(user);
  }

  @Roles(UserRole.USER)
  @Patch('hub-preferences')
  patchHubPreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.service.updateHubPreferences(user, body ?? {});
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('saved-filters')
  listSavedFilters(@CurrentUser() user: AuthenticatedUser) {
    return this.service.listSavedFilters(user);
  }

  @Roles(UserRole.USER)
  @Post('saved-filters')
  createSavedFilter(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSavedFilterV2Dto,
  ) {
    return this.service.createSavedFilter(user, dto);
  }

  @Roles(UserRole.USER)
  @Post('protected-fields/policy')
  upsertPolicy(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertFieldProtectionPolicyDto,
  ) {
    return this.service.upsertPolicy(user, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('protected-fields/reveal')
  revealProtected(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RevealProtectedFieldDto,
  ) {
    return this.service.revealProtectedField(user, dto);
  }
}
