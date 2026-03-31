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
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateCrmContactDto } from './dto/create-crm-contact.dto';
import { CreateCrmLeadDto } from './dto/create-crm-lead.dto';
import { ListCrmLeadsQueryDto } from './dto/list-crm-leads-query.dto';
import { ReorderCrmLeadsDto } from './dto/reorder-crm-leads.dto';
import { UpdateCrmContactDto } from './dto/update-crm-contact.dto';
import { UpdateCrmLeadDto } from './dto/update-crm-lead.dto';
import { CrmService } from './crm.service';

@ApiTags('CRM')
@ApiBearerAuth('access-token')
@Controller('crm')
export class CrmController {
  constructor(private readonly crmService: CrmService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('leads')
  @ApiOperation({
    summary: 'List leads (optional filters: status, assignedToUserId, q)',
    description:
      'Forbidden for **CLIENT_PORTAL** (client portal) accounts — internal CRM only.',
  })
  @ApiResponse({
    status: 200,
    schema: {
      example: {
        success: true,
        message: 'Success',
        data: [
          { id: 'ld_1', title: 'Enterprise', status: 'NEW', clientId: 'clt_1' },
        ],
      },
    },
  })
  listLeads(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListCrmLeadsQueryDto,
  ) {
    return this.crmService.listLeads(user, query);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('leads/:id')
  @ApiOperation({ summary: 'Get lead by id' })
  getLead(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.crmService.getLead(user, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('leads')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a lead' })
  @ApiResponse({ status: 201, description: 'Lead created' })
  createLead(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCrmLeadDto,
  ) {
    return this.crmService.createLead(user, dto);
  }

  @Roles(UserRole.USER)
  @Patch('leads/:id')
  @ApiOperation({
    summary: 'Update lead (appends statusHistory when status changes)',
  })
  updateLead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrmLeadDto,
  ) {
    return this.crmService.updateLead(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Post('leads/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reorder leads within a Kanban column (sets status + board positions)',
  })
  reorderLeads(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReorderCrmLeadsDto,
  ) {
    return this.crmService.reorderLeadsInColumn(user, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('contacts')
  @ApiOperation({ summary: 'List CRM contacts (people), optional search q' })
  listContacts(
    @CurrentUser() user: AuthenticatedUser,
    @Query('q') q?: string,
  ) {
    return this.crmService.listContacts(user, q);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('contacts')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a CRM contact' })
  createContact(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCrmContactDto,
  ) {
    return this.crmService.createContact(user, dto);
  }

  @Roles(UserRole.USER)
  @Patch('contacts/:id')
  @ApiOperation({ summary: 'Update a CRM contact' })
  updateContact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrmContactDto,
  ) {
    return this.crmService.updateContact(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete('contacts/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a CRM contact' })
  deleteContact(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.crmService.deleteContact(user, id);
  }
}
