import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { UserRole } from '@prisma/client';
import { BillingService } from './billing.service';
import { PlanLimitsService } from './plan-limits.service';
import { AddAddonDto } from './dto/add-addon.dto';
import { CreateCheckoutSessionDto } from './dto/create-checkout-session.dto';
import { SyncCheckoutSessionDto } from './dto/sync-checkout-session.dto';
import { RemoveAddonDto } from './dto/remove-addon.dto';
import { SelectPlanDto } from './dto/select-plan.dto';
import { UpdateStripePlatformConfigDto } from './dto/update-stripe-platform-config.dto';
import type { Request } from 'express';

@ApiTags('Billing')
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  @Public()
  @Get('plans')
  @ApiOperation({ summary: 'Public plan catalog' })
  @ApiResponse({
    status: 200,
    description: 'Plans with feature limits',
    schema: {
      example: {
        success: true,
        message: 'Success',
        data: [
          {
            code: 'free',
            name: 'Free',
            features: [{ key: 'seats', limitValue: 5 }],
          },
        ],
      },
    },
  })
  listPlans() {
    return this.billingService.listPlans();
  }

  @Public()
  @Get('addons')
  @ApiOperation({ summary: 'Public add-on catalog' })
  listAddons() {
    return this.billingService.listAddons();
  }

  @Get('subscription')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Subscription for current client' })
  getSubscription(@CurrentUser() user: AuthenticatedUser) {
    return this.billingService.getSubscription(user);
  }

  @Get('usage')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Usage meters for current client' })
  getUsage(@CurrentUser() user: AuthenticatedUser) {
    return this.billingService.getUsage(user);
  }

  @Get('tenant-usage')
  @ApiBearerAuth('access-token')
  // Tenant-wide seat / storage / worksheet counts are sensitive
  // operational data — limited to platform admins and tenant owners.
  // CLIENT (staff & client-portal) accounts must not see it.
  @Roles(UserRole.USER, UserRole.ADMIN)
  @ApiOperation({
    summary: 'Aggregated plan usage: storage, team seats, worksheets',
  })
  getTenantUsage(@CurrentUser() user: AuthenticatedUser) {
    if (!user.clientId) {
      throw new ForbiddenException('Usage is scoped to a client tenant');
    }
    return this.planLimits.getTenantUsageSnapshot(user.clientId);
  }

  @Post('select-plan')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Select / upgrade / downgrade plan (owner only)' })
  selectPlan(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SelectPlanDto,
  ) {
    return this.billingService.selectPlan(user, dto);
  }

  @Post('add-addon')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Add add-on to subscription' })
  addAddon(@CurrentUser() user: AuthenticatedUser, @Body() dto: AddAddonDto) {
    return this.billingService.addAddon(user, dto);
  }

  @Post('remove-addon')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'Remove add-on from subscription' })
  removeAddon(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RemoveAddonDto,
  ) {
    return this.billingService.removeAddon(user, dto);
  }

  @Post('stripe/checkout-session')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({
    summary: 'Create Stripe Checkout session (test mode supported)',
  })
  createCheckout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCheckoutSessionDto,
  ) {
    return this.billingService.createCheckoutSession(user, dto);
  }

  @Post('stripe/sync-checkout-session')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.USER)
  @ApiOperation({
    summary:
      'Confirm Checkout after redirect (when webhook is delayed); activates subscription',
  })
  syncCheckout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SyncCheckoutSessionDto,
  ) {
    return this.billingService.syncCheckoutSession(user, dto);
  }

  @Public()
  @SkipThrottle()
  @Post('stripe/webhook')
  @ApiOperation({ summary: 'Stripe webhook endpoint' })
  stripeWebhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Body() body: unknown,
    @Headers('stripe-signature') signature?: string,
  ) {
    return this.billingService.stripeWebhook({
      body,
      rawBody: req.rawBody,
      signature,
    });
  }

  @Public()
  @Get('stripe/config')
  @ApiOperation({ summary: 'Public Stripe publishable config for checkout UI' })
  getStripeConfig() {
    return this.billingService.getStripePlatformConfig();
  }

  @Put('stripe/config')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Update platform Stripe keys (admin only)' })
  updateStripeConfig(@Body() dto: UpdateStripePlatformConfigDto) {
    return this.billingService.updateStripePlatformConfig(dto);
  }

  @Post('stripe/sync/plan/:planId')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Create/update Stripe product + prices for a plan' })
  syncStripePlan(@Param('planId') planId: string) {
    return this.billingService.syncStripePlan(planId);
  }

  @Post('stripe/sync/addon/:addonId')
  @ApiBearerAuth('access-token')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Create/update Stripe product + price for an add-on' })
  syncStripeAddon(@Param('addonId') addonId: string) {
    return this.billingService.syncStripeAddon(addonId);
  }

  @Public()
  @SkipThrottle()
  @Post('stripe/internal/sync/plan/:planId')
  internalSyncStripePlan(
    @Param('planId') planId: string,
    @Headers('x-billing-sync-secret') secret?: string,
  ) {
    const expected = process.env.BILLING_SYNC_SECRET?.trim() ?? '';
    if (!expected || secret?.trim() !== expected) {
      throw new UnauthorizedException('Invalid billing sync secret');
    }
    return this.billingService.syncStripePlan(planId);
  }

  @Public()
  @SkipThrottle()
  @Post('stripe/internal/sync/addon/:addonId')
  internalSyncStripeAddon(
    @Param('addonId') addonId: string,
    @Headers('x-billing-sync-secret') secret?: string,
  ) {
    const expected = process.env.BILLING_SYNC_SECRET?.trim() ?? '';
    if (!expected || secret?.trim() !== expected) {
      throw new UnauthorizedException('Invalid billing sync secret');
    }
    return this.billingService.syncStripeAddon(addonId);
  }
}
