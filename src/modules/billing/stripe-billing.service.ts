import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingCycle, Prisma, SubscriptionStatus } from '@prisma/client';
import Stripe from 'stripe';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCheckoutSessionDto } from './dto/create-checkout-session.dto';

@Injectable()
export class StripeBillingService {
  private readonly logger = new Logger(StripeBillingService.name);
  private readonly stripe?: Stripe;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    const key =
      this.config.get<string>('stripe.secretKey') ??
      process.env.STRIPE_SECRET_KEY;
    if (key) {
      this.stripe = new Stripe(key, { apiVersion: '2025-02-24.acacia' as any });
    }
  }

  get isEnabled(): boolean {
    return !!this.stripe;
  }

  async createCheckoutSession(clientId: string, dto: CreateCheckoutSessionDto) {
    if (!this.stripe) throw new BadRequestException('Stripe is not configured');

    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      include: { owner: true },
    });
    if (!client) throw new BadRequestException('Client not found');

    const plan = await this.prisma.plan.findUnique({
      where: { id: dto.planId.trim() },
    });
    if (!plan) throw new BadRequestException('Plan not found');

    let customerId = client.stripeCustomerId ?? null;
    if (!customerId) {
      const customer = await this.stripe.customers.create({
        email: client.owner.email,
        name: client.name,
        metadata: { clientId: client.id },
      });
      customerId = customer.id;
      await this.prisma.client.update({
        where: { id: client.id },
        data: { stripeCustomerId: customerId },
      });
    }

    const billingCycle: BillingCycle = dto.billingCycle;
    const planAmount =
      billingCycle === 'YEARLY'
        ? plan.launchPriceAnnual
        : plan.launchPriceMonthly;
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [
      {
        price_data: {
          currency: 'usd',
          product_data: {
            name: `${plan.name} (${billingCycle.toLowerCase()})`,
          },
          unit_amount: Math.round(planAmount * 100),
          recurring: { interval: billingCycle === 'YEARLY' ? 'year' : 'month' },
        },
        quantity: 1,
      },
    ];

    if (dto.addOnIds?.length) {
      const addons = await this.prisma.addOn.findMany({
        where: { id: { in: dto.addOnIds }, isActive: true },
      });
      for (const addon of addons) {
        lineItems.push({
          price_data: {
            currency: 'usd',
            product_data: { name: addon.name },
            unit_amount: Math.round(addon.price * 100),
          },
          quantity: 1,
        });
      }
    }

    const session = await this.stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      success_url: dto.successUrl,
      cancel_url: dto.cancelUrl,
      line_items: lineItems,
      metadata: {
        clientId: client.id,
        planId: plan.id,
        billingCycle,
      },
    });
    return { url: session.url, sessionId: session.id };
  }

  async handleWebhookEvent(payload: {
    type: string;
    data: Record<string, unknown>;
  }) {
    if (payload.type === 'checkout.session.completed') {
      const data = payload.data as {
        id?: string;
        metadata?: {
          clientId?: string;
          planId?: string;
          billingCycle?: BillingCycle;
        };
        subscription?: string;
      };
      const clientId = data.metadata?.clientId;
      const planId = data.metadata?.planId;
      const cycle = data.metadata?.billingCycle ?? 'MONTHLY';
      if (!clientId || !planId)
        return { processed: false, reason: 'metadata_missing' };

      const now = new Date();
      const endDate = new Date(now);
      if (cycle === 'YEARLY')
        endDate.setUTCFullYear(endDate.getUTCFullYear() + 1);
      else endDate.setUTCMonth(endDate.getUTCMonth() + 1);

      await this.prisma.subscription.update({
        where: { clientId },
        data: {
          planId,
          billingCycle: cycle,
          status: SubscriptionStatus.ACTIVE,
          startDate: now,
          endDate,
          currentPeriodStart: now,
          currentPeriodEnd: endDate,
          stripeSubscriptionId: data.subscription ?? null,
        },
      });
      return { processed: true };
    }
    return { processed: false, reason: 'event_ignored' };
  }
}
