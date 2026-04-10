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
import { UserRole } from '@prisma/client';
import { Public } from '../../../common/decorators/public.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { CreateXeroInvoiceDto } from './dto/create-xero-invoice.dto';
import { XeroCallbackDto } from './dto/xero-callback.dto';
import { handleXeroOAuthBrowserCallback } from './xero-browser-callback.handler';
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

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Get('status')
  @ApiOperation({ summary: 'Get Xero connection health and readiness' })
  @ApiResponse({ status: 200 })
  status(@CurrentUser() actor: AuthenticatedUser) {
    return this.xero.getConnectionStatus(actor);
  }

  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @Post('invoices')
  @ApiOperation({ summary: 'Create a draft invoice in Xero Accounting' })
  @ApiBody({ type: CreateXeroInvoiceDto })
  @ApiResponse({ status: 200, description: 'Invoice created in Xero and mirrored locally' })
  createInvoice(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateXeroInvoiceDto,
  ) {
    return this.xero.createDraftInvoice(actor, dto);
  }

  @Public()
  @Get('callback')
  @ApiOperation({ summary: 'OAuth redirect from Xero (browser GET)' })
  @ApiQuery({ name: 'code', required: true })
  @ApiQuery({ name: 'state', required: true })
  @ApiResponse({ status: 200, description: 'Connection stored' })
  async callbackGet(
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
  @Post('callback')
  @ApiOperation({ summary: 'OAuth callback JSON (optional for SPA)' })
  @ApiBody({ type: XeroCallbackDto })
  @ApiResponse({ status: 200, description: 'Connection stored' })
  callbackPost(@Body() dto: XeroCallbackDto) {
    return this.xero.completeOAuth(dto.code, dto.state);
  }
}
