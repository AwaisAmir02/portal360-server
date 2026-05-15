import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Post,
  Req,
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
  @Roles(UserRole.USER, UserRole.CLIENT, UserRole.ADMIN)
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
}
