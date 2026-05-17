import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingCycle, Plan, SubscriptionStatus } from '@prisma/client';
import Stripe from 'stripe';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCheckoutSessionDto } from './dto/create-checkout-session.dto';
import { IntegrationOffboardingService } from '../integrations/integration-offboarding.service';

@Injectable()
export class StripeBillingService {
  private readonly logger = new Logger(StripeBillingService.name);
  private readonly stripe?: Stripe;
  private readonly webhookSecret?: string;
  private static readonly processedEventIds = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly integrationOffboarding: IntegrationOffboardingService,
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

  private parseNumber(raw: unknown): number | null {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string') {
      const parsed = Number(raw.trim());
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  private planLimits(plan: Pick<Plan, 'limits'>): Record<string, unknown> {
    return ((plan.limits ?? {}) as Record<string, unknown>) ?? {};
  }

  private stripeConfigFromPlan(plan: Pick<Plan, 'limits'>): {
    priceId: string | null;
    currency: string;
    trialDays: number;
  } {
    const limits = this.planLimits(plan);
    const stripe = ((limits.stripe ?? {}) as Record<string, unknown>) ?? {};
    const rawPriceId =
      typeof stripe.priceId === 'string' ? stripe.priceId.trim() : '';
    const rawCurrency =
      typeof limits.currency === 'string' ? limits.currency.trim() : '';
    const trialDays = Math.max(0, this.parseNumber(limits.trialDays) ?? 0);
    return {
      priceId: rawPriceId || null,
      currency: (rawCurrency || 'aud').toLowerCase(),
      trialDays,
    };
  }

  private checkoutSessionMeta(dto: {
    clientId: string;
    planId: string;
    billingCycle: BillingCycle;
    addOnIds?: string[];
  }) {
    return {
      clientId: dto.clientId,
      planId: dto.planId,
      billingCycle: dto.billingCycle,
      addOnIds: (dto.addOnIds ?? []).join(','),
    };
  }

  private extractStripeId(
    value:
      | string
      | null
      | undefined
      | { id?: string | null }
      | Stripe.SetupIntent
      | Stripe.Subscription
      | Stripe.Customer,
  ): string | null {
    if (typeof value === 'string') {
      const next = value.trim();
      return next || null;
    }
    if (value && typeof value === 'object' && typeof value.id === 'string') {
      const next = value.id.trim();
      return next || null;
    }
    return null;
  }

  private nextMonthlyAnchorAfter(trialEnd: Date): Date {
    const anchor = new Date(trialEnd);
    if (anchor.getUTCDate() === 1) return anchor;
    anchor.setUTCMonth(anchor.getUTCMonth() + 1, 1);
    return anchor;
  }

  private async ensureCustomerForClient(clientId: string) {
    if (!this.stripe) throw new BadRequestException('Stripe is not configured');
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      include: { owner: true },
    });
    if (!client) throw new BadRequestException('Client not found');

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

    return { client, customerId };
  }

  async createCheckoutSession(clientId: string, dto: CreateCheckoutSessionDto) {
    if (!this.stripe) throw new BadRequestException('Stripe is not configured');
    const key = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
    if (key && !key.startsWith('sk_')) {
      throw new BadRequestException(
        'STRIPE_SECRET_KEY must be a secret key (sk_...)',
      );
    }

    const plan = await this.prisma.plan.findUnique({
      where: { id: dto.planId.trim() },
    });
    if (!plan) throw new BadRequestException('Plan not found');

    const billingCycle: BillingCycle = dto.billingCycle;
    const { client, customerId } = await this.ensureCustomerForClient(clientId);
    const metadata = this.checkoutSessionMeta({
      clientId: client.id,
      planId: plan.id,
      billingCycle,
      addOnIds: dto.addOnIds,
    });

    const session = await this.stripe.checkout.sessions.create({
      mode: 'setup',
      customer: customerId,
      success_url: dto.successUrl,
      cancel_url: dto.cancelUrl,
      currency: 'aud',
      metadata,
      setup_intent_data: {
        metadata,
      },
    });
    return { url: session.url, sessionId: session.id };
  }

  /**
   * After Checkout redirect, sync subscription if the webhook has not run yet.
   */
  async syncCheckoutSessionForClient(clientId: string, sessionId: string) {
    if (!this.stripe) {
      throw new BadRequestException('Stripe is not configured');
    }
    const session = await this.stripe.checkout.sessions.retrieve(sessionId);
    const metaClientId = session.metadata?.clientId?.trim();
    if (!metaClientId || metaClientId !== clientId) {
      throw new BadRequestException('Checkout session does not belong to this workspace');
    }
    if (session.status !== 'complete') {
      throw new BadRequestException('Checkout session is not complete yet');
    }
    const planId = session.metadata?.planId?.trim();
    const cycle = session.metadata?.billingCycle ?? 'MONTHLY';
    if (!planId) {
      throw new BadRequestException('Checkout session is missing plan metadata');
    }

    if (session.mode === 'setup') {
      await this.createManagedSubscriptionFromSetupSession(session);
    } else {
      const stripeSubId = this.extractStripeId(
        session.subscription as string | { id?: string },
      );
      await this.applyCheckoutSubscriptionActivation({
        clientId,
        planId,
        billingCycle: cycle as BillingCycle,
        stripeSubscriptionId: stripeSubId,
      });
    }
    return { synced: true as const };
  }

  private async createManagedSubscriptionFromSetupSession(
    session: Stripe.Checkout.Session,
  ) {
    if (!this.stripe) throw new BadRequestException('Stripe is not configured');

    const clientId = session.metadata?.clientId?.trim();
    const planId = session.metadata?.planId?.trim();
    const billingCycle = (session.metadata?.billingCycle ?? 'MONTHLY') as BillingCycle;
    if (!clientId || !planId) {
      throw new BadRequestException('Checkout session is missing billing metadata');
    }

    const plan = await this.prisma.plan.findUnique({ where: { id: planId } });
    if (!plan) throw new BadRequestException('Plan not found');

    const customerId = this.extractStripeId(
      session.customer as string | Stripe.Customer | null,
    );
    const setupIntentId = this.extractStripeId(
      session.setup_intent as string | Stripe.SetupIntent | null,
    );
    if (!customerId || !setupIntentId) {
      throw new BadRequestException('Checkout session is missing Stripe setup details');
    }

    const setupIntent = await this.stripe.setupIntents.retrieve(setupIntentId);
    const paymentMethodId = this.extractStripeId(
      setupIntent.payment_method as string | { id?: string } | null,
    );
    if (!paymentMethodId) {
      throw new BadRequestException('No payment method was attached in Checkout');
    }

    await this.stripe.customers.update(customerId, {
      invoice_settings: { default_payment_method: paymentMethodId },
    });

    const cfg = this.stripeConfigFromPlan(plan);
    if (!cfg.priceId) {
      throw new BadRequestException(
        `Stripe price is missing for plan "${plan.code}"`,
      );
    }

    const items: Stripe.SubscriptionCreateParams.Item[] = [
      { price: cfg.priceId },
    ];

    const params: Stripe.SubscriptionCreateParams = {
      customer: customerId,
      default_payment_method: paymentMethodId,
      items,
      metadata: {
        clientId,
        planId,
        billingCycle,
        checkoutSessionId: session.id,
      },
    };

    if (cfg.trialDays > 0) {
      const trialEnd = new Date(Date.now() + cfg.trialDays * 24 * 60 * 60 * 1000);
      const trialEndTs = Math.floor(trialEnd.getTime() / 1000);
      params.trial_end = trialEndTs;

      if (billingCycle === 'MONTHLY') {
        const anchorTs = Math.floor(
          this.nextMonthlyAnchorAfter(trialEnd).getTime() / 1000,
        );
        params.billing_cycle_anchor = anchorTs;
        params.proration_behavior = 'create_prorations';
      }
    }

    let stripeSub: Stripe.Subscription | null = null;
    try {
      stripeSub = await this.stripe.subscriptions.create(params, {
        // Include priceId so that changing the price (e.g. test→live key swap) generates a fresh key.
        idempotencyKey: `checkout-session:${session.id}:${cfg.priceId ?? 'no-price'}`,
      });
    } catch (err: unknown) {
      // If Stripe rejects the price (e.g. live-mode price used with test-mode key) or the
      // idempotency key was already used with different params, still activate the workspace
      // so the user isn't locked out. The payment method is saved on the customer.
      const stripeErr = err as { type?: string; code?: string; message?: string };
      if (
        stripeErr?.type === 'StripeInvalidRequestError' ||
        stripeErr?.type === 'StripeIdempotencyError' ||
        stripeErr?.code === 'resource_missing' ||
        stripeErr?.code === 'idempotency_key_reused'
      ) {
        this.logger.warn(
          `Stripe subscription creation failed for session ${session.id}: ${stripeErr.message ?? String(err)}. Activating with setup-intent placeholder.`,
        );
        await this.applyCheckoutSubscriptionActivation({
          clientId,
          planId,
          billingCycle,
          stripeSubscriptionId: `setup:${setupIntentId}`,
          stripePriceId: cfg.priceId,
        });
        return;
      }
      throw err;
    }

    await this.applyCheckoutSubscriptionActivationFromStripe({
      clientId,
      planId,
      billingCycle,
      stripeSubscription: stripeSub,
    });
  }

  private async applyCheckoutSubscriptionActivation(params: {
    clientId: string;
    planId: string;
    billingCycle: BillingCycle;
    stripeSubscriptionId: string | null;
    stripePriceId?: string | null;
  }) {
    const {
      clientId,
      planId,
      billingCycle,
      stripeSubscriptionId,
      stripePriceId = null,
    } = params;
    const now = new Date();
    const endDate = new Date(now);
    if (billingCycle === 'YEARLY')
      endDate.setUTCFullYear(endDate.getUTCFullYear() + 1);
    else endDate.setUTCMonth(endDate.getUTCMonth() + 1);

    await this.prisma.subscription.upsert({
      where: { clientId },
      create: {
        clientId,
        planId,
        billingCycle,
        status: SubscriptionStatus.ACTIVE,
        startDate: now,
        endDate,
        currentPeriodStart: now,
        currentPeriodEnd: endDate,
        stripeSubscriptionId,
        stripePriceId,
      },
      update: {
        planId,
        billingCycle,
        status: SubscriptionStatus.ACTIVE,
        startDate: now,
        endDate,
        currentPeriodStart: now,
        currentPeriodEnd: endDate,
        stripeSubscriptionId,
        stripePriceId,
      },
    });
  }

  private async applyCheckoutSubscriptionActivationFromStripe(params: {
    clientId: string;
    planId: string;
    billingCycle: BillingCycle;
    stripeSubscription: Stripe.Subscription;
  }) {
    const { clientId, planId, billingCycle, stripeSubscription } = params;
    const statusMap: Record<string, SubscriptionStatus> = {
      active: SubscriptionStatus.ACTIVE,
      canceled: SubscriptionStatus.CANCELED,
      incomplete: SubscriptionStatus.PAST_DUE,
      incomplete_expired: SubscriptionStatus.EXPIRED,
      past_due: SubscriptionStatus.PAST_DUE,
      trialing: SubscriptionStatus.TRIALING,
      unpaid: SubscriptionStatus.PAST_DUE,
    };

    const stripeSub = stripeSubscription as Stripe.Subscription & {
      current_period_start?: number;
      current_period_end?: number;
    };

    await this.prisma.subscription.upsert({
      where: { clientId },
      create: {
        clientId,
        planId,
        billingCycle,
        status:
          statusMap[(stripeSub.status ?? '').toLowerCase()] ??
          SubscriptionStatus.ACTIVE,
        startDate: stripeSub.start_date
          ? new Date(stripeSub.start_date * 1000)
          : new Date(),
        endDate: stripeSub.current_period_end
          ? new Date(stripeSub.current_period_end * 1000)
          : new Date(),
        currentPeriodStart: stripeSub.current_period_start
          ? new Date(stripeSub.current_period_start * 1000)
          : new Date(),
        currentPeriodEnd: stripeSub.current_period_end
          ? new Date(stripeSub.current_period_end * 1000)
          : new Date(),
        stripeSubscriptionId: stripeSub.id,
        stripePriceId:
          stripeSub.items.data[0]?.price?.id?.trim() || null,
      },
      update: {
        planId,
        billingCycle,
        status:
          statusMap[(stripeSub.status ?? '').toLowerCase()] ??
          SubscriptionStatus.ACTIVE,
        startDate: stripeSub.start_date
          ? new Date(stripeSub.start_date * 1000)
          : undefined,
        endDate: stripeSub.current_period_end
          ? new Date(stripeSub.current_period_end * 1000)
          : undefined,
        currentPeriodStart: stripeSub.current_period_start
          ? new Date(stripeSub.current_period_start * 1000)
          : undefined,
        currentPeriodEnd: stripeSub.current_period_end
          ? new Date(stripeSub.current_period_end * 1000)
          : undefined,
        stripeSubscriptionId: stripeSub.id,
        stripePriceId:
          stripeSub.items.data[0]?.price?.id?.trim() || null,
      },
    });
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
        mode?: string;
        metadata?: {
          clientId?: string;
          planId?: string;
          billingCycle?: BillingCycle;
          addOnIds?: string;
        };
        subscription?: string | null;
        setup_intent?: string | null;
      };
      const clientId = data.metadata?.clientId;
      const planId = data.metadata?.planId;
      const cycle = data.metadata?.billingCycle ?? 'MONTHLY';
      if (!clientId || !planId)
        return { processed: false, reason: 'metadata_missing' };

      if (data.mode === 'setup') {
        const session = await this.stripe.checkout.sessions.retrieve(data.id!, {
          expand: ['setup_intent'],
        });
        await this.createManagedSubscriptionFromSetupSession(session);
        return { processed: true };
      }

      await this.applyCheckoutSubscriptionActivation({
        clientId,
        planId,
        billingCycle: cycle,
        stripeSubscriptionId: data.subscription ?? null,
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
        const mappedStatus =
          statusMap[(sub.status ?? '').toLowerCase()] ?? SubscriptionStatus.ACTIVE;
        await this.prisma.subscription.updateMany({
          where: { stripeSubscriptionId: sub.id },
          data: {
            status: mappedStatus,
            currentPeriodStart: sub.current_period_start
              ? new Date(sub.current_period_start * 1000)
              : undefined,
            currentPeriodEnd: sub.current_period_end
              ? new Date(sub.current_period_end * 1000)
              : undefined,
          },
        });
        if (
          mappedStatus === SubscriptionStatus.CANCELED &&
          event.type === 'customer.subscription.deleted'
        ) {
          const subs = await this.prisma.subscription.findMany({
            where: { stripeSubscriptionId: sub.id },
            select: { clientId: true },
          });
          for (const row of subs) {
            await this.integrationOffboarding.onSubscriptionEnded(
              row.clientId,
              'stripe_subscription_deleted',
            );
          }
        }
        return { processed: true };
      }
    }
    return { processed: false, reason: 'event_ignored' };
  }
}
