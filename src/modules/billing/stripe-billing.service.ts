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
  private readonly webhookSecret?: string;
  private static readonly processedEventIds = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    const key =
      this.config.get<string>('stripe.secretKey') ??
      process.env.STRIPE_SECRET_KEY;
    this.webhookSecret =
      this.config.get<string>('stripe.webhookSecret') ??
      process.env.STRIPE_WEBHOOK_SECRET;
    if (key) {
      this.stripe = new Stripe(key, { apiVersion: '2025-02-24.acacia' as any });
    }
  }

  get isEnabled(): boolean {
    return !!this.stripe;
  }

  async createCheckoutSession(clientId: string, dto: CreateCheckoutSessionDto) {
    if (!this.stripe) throw new BadRequestException('Stripe is not configured');
    const key = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
    if (key && !key.startsWith('sk_')) {
      throw new BadRequestException(
        'STRIPE_SECRET_KEY must be a secret key (sk_...)',
      );
    }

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
    rawBody?: Buffer;
    signature?: string;
    body?: unknown;
  }) {
    if (!this.stripe) {
      return { processed: false, reason: 'stripe_not_configured' };
    }
    let event: Stripe.Event;
    if (payload.rawBody && payload.signature && this.webhookSecret) {
      event = this.stripe.webhooks.constructEvent(
        payload.rawBody,
        payload.signature,
        this.webhookSecret,
      );
    } else {
      event = payload.body as Stripe.Event;
    }
    if (!event?.id || !event.type) {
      return { processed: false, reason: 'invalid_event' };
    }
    if (StripeBillingService.processedEventIds.has(event.id)) {
      return { processed: true, duplicate: true };
    }
    StripeBillingService.processedEventIds.add(event.id);

    if (event.type === 'checkout.session.completed') {
      const data = event.data.object as {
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

      await this.prisma.subscription.upsert({
        where: { clientId },
        create: {
          clientId,
          planId,
          billingCycle: cycle,
          status: SubscriptionStatus.ACTIVE,
          startDate: now,
          endDate,
          currentPeriodStart: now,
          currentPeriodEnd: endDate,
          stripeSubscriptionId: data.subscription ?? null,
        },
        update: {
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
    if (event.type === 'invoice.payment_failed') {
      const invoice = event.data.object as { customer?: string | null };
      const customerId = invoice.customer;
      if (typeof customerId === 'string' && customerId.trim()) {
        const client = await this.prisma.client.findFirst({
          where: { stripeCustomerId: customerId.trim() },
          select: { id: true },
        });
        if (client) {
          await this.prisma.subscription.updateMany({
            where: { clientId: client.id },
            data: { status: SubscriptionStatus.PAST_DUE },
          });
          return { processed: true };
        }
      }
      return { processed: false, reason: 'client_not_found' };
    }
    if (
      event.type === 'customer.subscription.deleted' ||
      event.type === 'customer.subscription.updated'
    ) {
      const sub = event.data.object as {
        id?: string;
        status?: string;
        current_period_start?: number;
        current_period_end?: number;
      };
      if (sub.id) {
        const statusMap: Record<string, SubscriptionStatus> = {
          active: SubscriptionStatus.ACTIVE,
          canceled: SubscriptionStatus.CANCELED,
          past_due: SubscriptionStatus.PAST_DUE,
          unpaid: SubscriptionStatus.PAST_DUE,
          trialing: SubscriptionStatus.TRIALING,
        };
        await this.prisma.subscription.updateMany({
          where: { stripeSubscriptionId: sub.id },
          data: {
            status:
              statusMap[(sub.status ?? '').toLowerCase()] ??
              SubscriptionStatus.ACTIVE,
            currentPeriodStart: sub.current_period_start
              ? new Date(sub.current_period_start * 1000)
              : undefined,
            currentPeriodEnd: sub.current_period_end
              ? new Date(sub.current_period_end * 1000)
              : undefined,
          },
        });
        return { processed: true };
      }
    }
    return { processed: false, reason: 'event_ignored' };
  }
}
