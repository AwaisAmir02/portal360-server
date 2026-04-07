import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Public } from '../../../common/decorators/public.decorator';
import { handleEmailOAuthBrowserCallback } from './email-oauth-callback.handler';
import { GmailIntegrationService } from './gmail-integration.service';
import { OutlookIntegrationService } from './outlook-integration.service';

/**
 * Legacy callback paths (`/api/V2/google/callback`, `/api/V2/outlook/callback`) so
 * Google Cloud / Azure redirect URIs can match older Portal360 registrations.
 * Set `GMAIL_OAUTH_REDIRECT_URI` / `OUTLOOK_OAUTH_REDIRECT_URI` to the same origin + path.
 */
@ApiTags('Integrations — Email OAuth (legacy V2 paths)')
@Controller('V2')
export class LegacyV2EmailOAuthController {
  constructor(
    private readonly gmail: GmailIntegrationService,
    private readonly outlook: OutlookIntegrationService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Get('google/callback')
  @ApiOperation({ summary: 'Gmail OAuth redirect (legacy path)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  @ApiResponse({ status: 302, description: 'Redirect to app after connect' })
  async gmailCallback(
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
  @Get('outlook/callback')
  @ApiOperation({ summary: 'Outlook OAuth redirect (legacy path)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  @ApiResponse({ status: 302, description: 'Redirect to app after connect' })
  async outlookCallback(
    @Res({ passthrough: false }) res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') oauthError?: string,
    @Query('error_description') oauthErrorDesc?: string,
  ) {
    await handleEmailOAuthBrowserCallback(
      res,
      this.config,
      'OUTLOOK',
      (c, s) => this.outlook.completeOAuth(c, s),
      { code, state, oauthError, oauthErrorDesc },
    );
  }
}
