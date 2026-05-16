import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { handleXeroAuthBrowserCallback } from './auth-xero-browser-callback.handler';
import { AuthXeroService } from './auth-xero.service';

/**
 * Sign in with Xero redirect URI (no `/api` prefix).
 * Register in Xero Developer Portal as e.g. `http://localhost:8080/xero/login-callback`.
 */
@ApiTags('Auth')
@Controller()
export class AuthXeroRootController {
  constructor(private readonly authXero: AuthXeroService) {}

  @Public()
  @Get('xero/login-callback')
  @ApiOperation({ summary: 'Xero Sign-In OAuth redirect (browser)' })
  async xeroLoginCallback(
    @Res({ passthrough: false }) res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') oauthError?: string,
    @Query('error_description') oauthErrorDesc?: string,
  ) {
    await handleXeroAuthBrowserCallback(res, this.authXero, {
      code,
      state,
      oauthError,
      oauthErrorDesc,
    });
  }
}
