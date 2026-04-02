import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { Public } from '../../../common/decorators/public.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { handleEmailOAuthBrowserCallback } from './email-oauth-callback.handler';
import { GmailIntegrationService } from './gmail-integration.service';

@ApiTags('Integrations — Gmail')
@Controller('integrations/gmail')
export class GmailIntegrationController {
  constructor(
    private readonly gmail: GmailIntegrationService,
    private readonly config: ConfigService,
  ) {}

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('authorize')
  @ApiOperation({ summary: 'Get Gmail OAuth authorization URL' })
  @ApiResponse({ status: 200, description: 'URL and state for OAuth' })
  authorize(@CurrentUser() actor: AuthenticatedUser) {
    return this.gmail.buildAuthorizeResponse(actor);
  }

  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'OAuth redirect from Google (browser GET)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  @ApiResponse({ status: 302, description: 'Redirect to app after connect' })
  async callbackGet(
    @Res({ passthrough: false }) res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') oauthError?: string,
    @Query('error_description') oauthErrorDesc?: string,
  ) {
    await handleEmailOAuthBrowserCallback(
      res,
      this.config,
      'GMAIL',
      (c, s) => this.gmail.completeOAuth(c, s),
      { code, state, oauthError, oauthErrorDesc },
    );
  }

  @Public()
  @Post('callback')
  @ApiOperation({ summary: 'OAuth callback JSON (optional for SPA)' })
  @ApiBody({
    schema: { properties: { code: { type: 'string' }, state: { type: 'string' } } },
  })
  callbackPost(@Body() body: { code: string; state: string }) {
    return this.gmail.completeOAuth(body.code, body.state);
  }
}
