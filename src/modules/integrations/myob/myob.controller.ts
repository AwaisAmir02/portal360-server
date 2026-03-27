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
import { MyobCallbackDto } from './dto/myob-callback.dto';
import { MyobIntegrationService } from './myob-integration.service';

@ApiTags('Integrations — MYOB')
@Controller('integrations/myob')
export class MyobIntegrationController {
  constructor(private readonly myob: MyobIntegrationService) {}

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('authorize')
  @ApiOperation({ summary: 'Get MYOB OAuth authorization URL' })
  @ApiResponse({ status: 200, description: 'URL and state for OAuth' })
  async authorize(@CurrentUser() actor: AuthenticatedUser) {
    return this.myob.buildAuthorizeResponse(actor);
  }

  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'OAuth redirect from MYOB (browser GET)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  @ApiResponse({ status: 200, description: 'Connection stored' })
  callbackGet(@Query('code') code?: string, @Query('state') state?: string) {
    if (!code?.trim() || !state?.trim()) {
      throw new BadRequestException('Missing code or state');
    }
    return this.myob.completeOAuth(code.trim(), state.trim());
  }

  @Public()
  @Post('callback')
  @ApiOperation({ summary: 'OAuth callback JSON (optional for SPA)' })
  @ApiBody({ type: MyobCallbackDto })
  @ApiResponse({ status: 200, description: 'Connection stored' })
  callbackPost(@Body() dto: MyobCallbackDto) {
    return this.myob.completeOAuth(dto.code, dto.state);
  }
}
