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
import { XeroCallbackDto } from './dto/xero-callback.dto';
import { XeroIntegrationService } from './xero-integration.service';

@ApiTags('Integrations — Xero')
@Controller('integrations/xero')
export class XeroIntegrationController {
  constructor(private readonly xero: XeroIntegrationService) {}

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('authorize')
  @ApiOperation({ summary: 'Get Xero OAuth authorization URL' })
  @ApiResponse({ status: 200, description: 'URL and state for OAuth' })
  async authorize(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.buildAuthorizeResponse(actor);
  }

  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'OAuth redirect from Xero (browser GET)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  @ApiResponse({ status: 200, description: 'Connection stored' })
  callbackGet(@Query('code') code?: string, @Query('state') state?: string) {
    if (!code?.trim() || !state?.trim()) {
      throw new BadRequestException('Missing code or state');
    }
    return this.xero.completeOAuth(code.trim(), state.trim());
  }

  @Public()
  @Post('callback')
  @ApiOperation({ summary: 'OAuth callback JSON (optional for SPA)' })
  @ApiBody({ type: XeroCallbackDto })
  @ApiResponse({ status: 200, description: 'Connection stored' })
  callbackPost(@Body() dto: XeroCallbackDto) {
    return this.xero.completeOAuth(dto.code, dto.state);
  }
}
