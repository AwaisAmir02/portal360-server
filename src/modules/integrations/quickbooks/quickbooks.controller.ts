import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Public } from '../../../common/decorators/public.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { QuickbooksCallbackDto } from './dto/quickbooks-callback.dto';
import { QuickbooksIntegrationService } from './quickbooks-integration.service';

@ApiTags('Integrations — QuickBooks')
@Controller('integrations/quickbooks')
export class QuickbooksIntegrationController {
  constructor(private readonly quickbooks: QuickbooksIntegrationService) {}

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('authorize')
  @ApiOperation({ summary: 'Get QuickBooks Online OAuth authorization URL' })
  @ApiResponse({ status: 200, description: 'URL and state for OAuth' })
  async authorize(@CurrentUser() actor: AuthenticatedUser) {
    return this.quickbooks.buildAuthorizeResponse(actor);
  }

  @Public()
  @Get('callback')
  @ApiOperation({
    summary: 'OAuth redirect from Intuit (browser GET — includes realmId)',
  })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  @ApiQuery({
    name: 'realmId',
    required: true,
    description: 'QuickBooks company realm id (required for API calls)',
  })
  @ApiResponse({ status: 200, description: 'Connection stored' })
  callbackGet(
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('realmId') realmId?: string,
  ) {
    if (!code?.trim() || !state?.trim()) {
      throw new BadRequestException('Missing code or state');
    }
    return this.quickbooks.completeOAuth(
      code.trim(),
      state.trim(),
      realmId?.trim(),
    );
  }

  @Public()
  @Post('callback')
  @ApiOperation({ summary: 'OAuth callback JSON (optional for SPA)' })
  @ApiBody({ type: QuickbooksCallbackDto })
  @ApiResponse({ status: 200, description: 'Connection stored' })
  callbackPost(@Body() dto: QuickbooksCallbackDto) {
    return this.quickbooks.completeOAuth(
      dto.code,
      dto.state,
      dto.realmId?.trim(),
    );
  }
}
