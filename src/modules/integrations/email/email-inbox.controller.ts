import {
  BadRequestException,
  Controller,
  Get,
  Param,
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
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { EmailInboxService } from './email-inbox.service';

@ApiTags('Integrations — Email inbox')
@ApiBearerAuth('access-token')
@Controller('integrations/email')
export class EmailInboxController {
  constructor(private readonly inbox: EmailInboxService) {}

  @Roles(UserRole.USER)
  @Get('inbox')
  @ApiOperation({ summary: 'List inbox messages (Gmail or Outlook)' })
  @ApiQuery({ name: 'provider', required: true, enum: ['GMAIL', 'OUTLOOK'] })
  @ApiQuery({ name: 'cursor', required: false, description: 'Pagination token' })
  @ApiQuery({ name: 'limit', required: false, description: 'Page size (default 20, max 50)' })
  @ApiResponse({ status: 200, description: 'Inbox page' })
  listInbox(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('provider') providerRaw: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const provider = this.parseMailProvider(providerRaw);
    const limit =
      limitRaw !== undefined && limitRaw !== ''
        ? Number.parseInt(limitRaw, 10)
        : undefined;
    if (limitRaw && (Number.isNaN(limit!) || limit! < 1)) {
      throw new BadRequestException('limit must be a positive number');
    }
    return this.inbox.listInbox(actor, provider, cursor, limit);
  }

  @Roles(UserRole.USER)
  @Get('messages/:messageId')
  @ApiOperation({ summary: 'Get a single message body and headers' })
  @ApiParam({ name: 'messageId', description: 'Provider message id' })
  @ApiQuery({ name: 'provider', required: true, enum: ['GMAIL', 'OUTLOOK'] })
  @ApiResponse({ status: 200, description: 'Message detail' })
  getMessage(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('messageId') messageId: string,
    @Query('provider') providerRaw: string,
  ) {
    const provider = this.parseMailProvider(providerRaw);
    return this.inbox.getMessage(actor, provider, messageId);
  }

  private parseMailProvider(raw: string): 'GMAIL' | 'OUTLOOK' {
    const p = raw?.trim().toUpperCase();
    if (p === 'GMAIL' || p === 'OUTLOOK') return p;
    throw new BadRequestException('provider must be GMAIL or OUTLOOK');
  }
}
