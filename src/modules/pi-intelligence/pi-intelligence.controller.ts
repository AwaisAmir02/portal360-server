import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateLeadFromExternalDto } from './dto/create-lead-from-external.dto';
import { LinkExternalContactDto } from './dto/link-external-contact.dto';
import { PiContactsQueryDto } from './dto/pi-contacts-query.dto';
import { PiIntelligenceService } from './pi-intelligence.service';

@ApiTags('PI Intelligence')
@ApiBearerAuth('access-token')
@Controller('pi-intelligence')
export class PiIntelligenceController {
  constructor(private readonly pi: PiIntelligenceService) {}

  @Roles(UserRole.USER)
  @Get('status')
  @ApiOperation({
    summary: 'Connection + synced contact counts for Xero / MYOB / QuickBooks',
  })
  @ApiResponse({ status: 200, description: 'Per-provider status' })
  status(@CurrentUser() actor: AuthenticatedUser) {
    return this.pi.status(actor);
  }

  @Roles(UserRole.USER)
  @Get('crm-leads')
  @ApiOperation({ summary: 'CRM leads for “link to existing” picker' })
  @ApiQuery({ name: 'q', required: false })
  listCrmTargets(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('q') q?: string,
  ) {
    return this.pi.listCrmTargets(actor, q);
  }

  @Roles(UserRole.USER)
  @Get('providers/:provider/contacts')
  @ApiOperation({
    summary: 'List synced contacts with mapping state (PI Intelligence)',
    description:
      'Uses `SyncedExternalRecord` + `ExternalContactMapping`. Filter: unmapped | mapped | ignored | all.',
  })
  @ApiParam({ name: 'provider', enum: ['xero', 'myob', 'quickbooks'] })
  listContacts(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('provider') provider: string,
    @Query() query: PiContactsQueryDto,
  ) {
    return this.pi.listContacts(actor, provider, {
      filter: query.filter ?? 'all',
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 25,
    });
  }

  /** Spec alias: same as `providers/:provider/contacts`. */
  @Roles(UserRole.USER)
  @Get('integrations/:provider/contacts')
  @ApiOperation({
    summary: 'Alias of GET /pi-intelligence/providers/:provider/contacts',
  })
  @ApiParam({ name: 'provider', enum: ['xero', 'myob', 'quickbooks'] })
  listContactsAlias(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('provider') provider: string,
    @Query() query: PiContactsQueryDto,
  ) {
    return this.pi.listContacts(actor, provider, {
      filter: query.filter ?? 'all',
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 25,
    });
  }

  @Roles(UserRole.USER)
  @Post('providers/:provider/resync')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Enqueue full accounting sync (BullMQ)' })
  resync(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('provider') provider: string,
  ) {
    return this.pi.resync(actor, provider);
  }

  @Roles(UserRole.USER)
  @Post('providers/:provider/contacts/:resourceType/:externalId/ignore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark external contact as ignored' })
  ignore(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('provider') provider: string,
    @Param('resourceType') resourceType: string,
    @Param('externalId') externalId: string,
  ) {
    return this.pi.ignoreContact(actor, provider, resourceType, externalId);
  }

  @Roles(UserRole.USER)
  @Post('providers/:provider/contacts/:resourceType/:externalId/link')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Map external contact to an existing CRM lead' })
  link(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('provider') provider: string,
    @Param('resourceType') resourceType: string,
    @Param('externalId') externalId: string,
    @Body() body: LinkExternalContactDto,
  ) {
    return this.pi.linkToLead(
      actor,
      provider,
      resourceType,
      externalId,
      body.crmLeadId,
    );
  }

  @Roles(UserRole.USER)
  @Post('providers/:provider/contacts/:resourceType/:externalId/create-lead')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create CRM lead from synced payload and mark as mapped',
  })
  createLead(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('provider') provider: string,
    @Param('resourceType') resourceType: string,
    @Param('externalId') externalId: string,
    @Body() body: CreateLeadFromExternalDto,
  ) {
    return this.pi.createLeadFromExternal(
      actor,
      provider,
      resourceType,
      externalId,
      body,
    );
  }
}
