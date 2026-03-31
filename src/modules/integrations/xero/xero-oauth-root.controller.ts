import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { handleXeroOAuthBrowserCallback } from './xero-browser-callback.handler';
import { XeroIntegrationService } from './xero-integration.service';

/**
 * Fixed redirect URIs (`/xero-callback`, `/xero/login-callback`) without `/api` prefix.
 * Registered via `setGlobalPrefix('api', { exclude: [...] })` in `main.ts`.
 */
@Controller()
export class XeroOAuthRootController {
  constructor(private readonly xero: XeroIntegrationService) {}

  @Public()
  @Get('xero-callback')
  async xeroCallback(
    @Res({ passthrough: false }) res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') oauthError?: string,
    @Query('error_description') oauthErrorDesc?: string,
  ) {
    await handleXeroOAuthBrowserCallback(res, this.xero, {
      code,
      state,
      oauthError,
      oauthErrorDesc,
    });
  }

  @Public()
  @Get('xero/login-callback')
  async xeroLoginCallback(
    @Res({ passthrough: false }) res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') oauthError?: string,
    @Query('error_description') oauthErrorDesc?: string,
  ) {
    await handleXeroOAuthBrowserCallback(res, this.xero, {
      code,
      state,
      oauthError,
      oauthErrorDesc,
    });
  }
}
