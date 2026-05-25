import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { BillingCycle, Plan, SubscriptionStatus } from '@prisma/client';
import Stripe from 'stripe';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { CreateCheckoutSessionDto } from './dto/create-checkout-session.dto';
import { IntegrationOffboardingService } from '../integrations/integration-offboarding.service';
import { StripePlatformConfigService } from './stripe-platform-config.service';

@Injectable()
export class StripeBillingService {
  private readonly logger = new Logger(StripeBillingService.name);
  private static readonly processedEventIds = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly platformConfig: StripePlatformConfigService,
    private readonly integrationOffboarding: IntegrationOffboardingService,
    private readonly redis: RedisService,
  ) {}

  private async stripeClient(): Promise<Stripe> {
    const cfg = await this.platformConfig.getResolvedConfig();
    if (!cfg.secretKey.startsWith('sk_')) {
      throw new BadRequestException('Stripe is not configured');
    }
    return new Stripe(cfg.secretKey, {
      apiVersion: '2025-02-24.acacia' as Stripe.LatestApiVersion,
    });
  }

  async isEnabled(): Promise<boolean> {
    const cfg = await this.platformConfig.getResolvedConfig();
    return cfg.secretKey.startsWith('sk_');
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

  private stripeConfigFromPlan(
    plan: Pick<Plan, 'limits'>,
    billingCycle: BillingCycle = 'MONTHLY',
  ): { priceId: string | null; currency: string; trialDays: number } {
    const limits = this.planLimits(plan);
    const stripe = ((limits.stripe ?? {}) as Record<string, unknown>) ?? {};
    const monthlyPriceId =
      typeof stripe.monthlyPriceId === 'string'
        ? stripe.monthlyPriceId.trim()
        : '';
    const annualPriceId =
      typeof stripe.annualPriceId === 'string'
        ? stripe.annualPriceId.trim()
        : '';
    const fallbackPriceId =
      typeof stripe.priceId === 'string' ? stripe.priceId.trim() : '';
    const cyclePriceId =
      billingCycle === 'YEARLY'
        ? annualPriceId || fallbackPriceId
        : monthlyPriceId || fallbackPriceId;
    const rawCurrency =
      typeof limits.currency === 'string' ? limits.currency.trim() : '';
    const trialDays = Math.max(0, this.parseNumber(limits.trialDays) ?? 0);
    return {
      priceId: cyclePriceId || null,
      currency: (rawCurrency || 'aud').toLowerCase(),
      trialDays,
    };
  }

  private addonStripePriceId(metadata: unknown): string | null {
    const meta = ((metadata ?? {}) as Record<string, unknown>) ?? {};
    const stripe = (meta.stripe ?? {}) as Record<string, unknown>;
    const priceId =
      typeof stripe.priceId === 'string' ? stripe.priceId.trim() : '';
    return priceId || null;
  }

  private parseAddOnIds(raw?: string): string[] {
    if (!raw?.trim()) return [];
    return raw.split(',').map((id) => id.trim()).filter(Boolean);
  }

  private parseLicensedSeats(raw?: string | number, fallback = 1): number {
    const parsed =
      typeof raw === 'number'
        ? raw
        : raw?.trim()
          ? Number.parseInt(raw.trim(), 10)
          : fallback;
    if (!Number.isFinite(parsed) || parsed < 1) return Math.max(1, fallback);
    return Math.min(10_000, Math.floor(parsed));
  }

  private checkoutSessionMeta(dto: {
    clientId: string;
    planId: string;
    billingCycle: BillingCycle;
    addOnIds?: string[];
    licensedSeats: number;
  }) {
    return {
      clientId: dto.clientId,
      planId: dto.planId,
      billingCycle: dto.billingCycle,
      addOnIds: (dto.addOnIds ?? []).join(','),
      licensedSeats: String(dto.licensedSeats),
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
    const stripe = await this.stripeClient();
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      include: { owner: true },
    });
    if (!client) throw new BadRequestException('Client not found');

    let customerId = client.stripeCustomerId ?? null;
    if (!customerId) {
      const customer = await stripe.customers.create({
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
    const stripe = await this.stripeClient();
    const plan = await this.prisma.plan.findUnique({
      where: { id: dto.planId.trim() },
    });
    if (!plan) throw new BadRequestException('Plan not found');

    const billingCycle: BillingCycle = dto.billingCycle;
    const cfg = this.stripeConfigFromPlan(plan, billingCycle);
    const { client, customerId } = await this.ensureCustomerForClient(clientId);
    const subRow = await this.prisma.subscription.findUnique({
      where: { clientId },
      select: { licensedSeats: true },
    });
    let licensedSeats = subRow?.licensedSeats ?? 1;
    if (dto.licensedSeats !== undefined) {
      licensedSeats = this.parseLicensedSeats(dto.licensedSeats, licensedSeats);
      await this.prisma.subscription.update({
        where: { clientId },
        data: { licensedSeats },
      });
    }
    const metadata = this.checkoutSessionMeta({
      clientId: client.id,
      planId: plan.id,
      billingCycle,
      addOnIds: dto.addOnIds,
      licensedSeats,
    });

    const session = await stripe.checkout.sessions.create({
      mode: 'setup',
      customer: customerId,
      success_url: dto.successUrl,
      cancel_url: dto.cancelUrl,
      currency: cfg.currency,
      metadata,
      setup_intent_data: { metadata },
    });
    return { url: session.url, sessionId: session.id };
  }

  async syncCheckoutSessionForClient(clientId: string, sessionId: string) {
    const stripe = await this.stripeClient();
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const metaClientId = session.metadata?.clientId?.trim();
    if (!metaClientId || metaClientId !== clientId) {
      throw new BadRequestException(
        'Checkout session does not belong to this workspace',
      );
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
    await this.redis.del(`client:me:${clientId}`);
    return { synced: true as const };
  }

  private async persistSubscriptionAddons(
    subscriptionId: string,
    addOnIds: string[],
  ) {
    for (const addOnId of addOnIds) {
      await this.prisma.subscriptionAddOn.upsert({
        where: {
          subscriptionId_addOnId: { subscriptionId, addOnId },
        },
        create: { subscriptionId, addOnId, quantity: 1 },
        update: {},
      });
    }
  }

  private async createManagedSubscriptionFromSetupSession(
    session: Stripe.Checkout.Session,
  ) {
    const stripe = await this.stripeClient();

    const clientId = session.metadata?.clientId?.trim();
    const planId = session.metadata?.planId?.trim();
    const billingCycle = (session.metadata?.billingCycle ??
      'MONTHLY') as BillingCycle;
    const addOnIds = this.parseAddOnIds(session.metadata?.addOnIds);
    if (!clientId || !planId) {
      throw new BadRequestException('Checkout session is missing billing metadata');
    }

    const subRow = await this.prisma.subscription.findUnique({
      where: { clientId },
      select: { licensedSeats: true, status: true, currentPeriodEnd: true },
    });
    const licensedSeats = this.parseLicensedSeats(
      session.metadata?.licensedSeats,
      subRow?.licensedSeats ?? 1,
    );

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

    const setupIntent = await stripe.setupIntents.retrieve(setupIntentId);
    const paymentMethodId = this.extractStripeId(
      setupIntent.payment_method as string | { id?: string } | null,
    );
    if (!paymentMethodId) {
      throw new BadRequestException('No payment method was attached in Checkout');
    }

    await stripe.customers.update(customerId, {
      invoice_settings: { default_payment_method: paymentMethodId },
    });

    const cfg = this.stripeConfigFromPlan(plan, billingCycle);
    if (!cfg.priceId) {
      throw new BadRequestException(
        `Stripe price is missing for plan "${plan.code}". Sync the plan catalog from admin.`,
      );
    }

    const addons =
      addOnIds.length > 0
        ? await this.prisma.addOn.findMany({ where: { id: { in: addOnIds } } })
        : [];

    const items: Stripe.SubscriptionCreateParams.Item[] = [
      { price: cfg.priceId, quantity: licensedSeats },
    ];
    for (const addon of addons) {
      const addonPriceId = this.addonStripePriceId(addon.metadata);
      if (addonPriceId) items.push({ price: addonPriceId });
    }

    const params: Stripe.SubscriptionCreateParams = {
      customer: customerId,
      default_payment_method: paymentMethodId,
      items,
      metadata: {
        clientId,
        planId,
        billingCycle,
        licensedSeats: String(licensedSeats),
        checkoutSessionId: session.id,
      },
    };

    const remainingTrialEnd =
      subRow?.status === SubscriptionStatus.TRIALING &&
      subRow.currentPeriodEnd &&
      subRow.currentPeriodEnd.getTime() > Date.now()
        ? subRow.currentPeriodEnd
        : null;

    if (remainingTrialEnd) {
      params.trial_end = Math.floor(remainingTrialEnd.getTime() / 1000);
      if (billingCycle === 'MONTHLY') {
        params.billing_cycle_anchor = Math.floor(
          this.nextMonthlyAnchorAfter(remainingTrialEnd).getTime() / 1000,
        );
        params.proration_behavior = 'create_prorations';
      }
    } else if (cfg.trialDays > 0) {
      const trialEnd = new Date(Date.now() + cfg.trialDays * 24 * 60 * 60 * 1000);
      params.trial_end = Math.floor(trialEnd.getTime() / 1000);
      if (billingCycle === 'MONTHLY') {
        params.billing_cycle_anchor = Math.floor(
          this.nextMonthlyAnchorAfter(trialEnd).getTime() / 1000,
        );
        params.proration_behavior = 'create_prorations';
      }
    }

    let stripeSub: Stripe.Subscription | null = null;
    try {
      stripeSub = await stripe.subscriptions.create(params, {
        idempotencyKey: `checkout-session:${session.id}:${cfg.priceId ?? 'no-price'}`,
      });
    } catch (err: unknown) {
      const stripeErr = err as { type?: string; code?: string; message?: string };
      if (
        stripeErr?.type === 'StripeInvalidRequestError' ||
        stripeErr?.type === 'StripeIdempotencyError' ||
        stripeErr?.code === 'resource_missing' ||
        stripeErr?.code === 'idempotency_key_reused'
      ) {
        this.logger.warn(
          `Stripe subscription creation failed for session ${session.id}: ${stripeErr.message ?? String(err)}`,
        );
        await this.applyCheckoutSubscriptionActivation({
          clientId,
          planId,
          billingCycle,
          stripeSubscriptionId: `setup:${setupIntentId}`,
          stripePriceId: cfg.priceId,
        });
        const subRow = await this.prisma.subscription.findUnique({
          where: { clientId },
          select: { id: true },
        });
        if (subRow && addOnIds.length > 0) {
          await this.persistSubscriptionAddons(subRow.id, addOnIds);
        }
        return;
      }
      throw err;
    }

    await this.applyCheckoutSubscriptionActivationFromStripe({
      clientId,
      planId,
      billingCycle,
      stripeSubscription: stripeSub,
      addOnIds,
    });
    await this.prisma.subscription.updateMany({
      where: { clientId },
      data: { licensedSeats },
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
    addOnIds?: string[];
  }) {
    const { clientId, planId, billingCycle, stripeSubscription, addOnIds = [] } =
      params;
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
        stripePriceId: stripeSub.items.data[0]?.price?.id?.trim() || null,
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
        stripePriceId: stripeSub.items.data[0]?.price?.id?.trim() || null,
      },
    });

    if (addOnIds.length > 0) {
      const subRow = await this.prisma.subscription.findUnique({
        where: { clientId },
        select: { id: true },
      });
      if (subRow) await this.persistSubscriptionAddons(subRow.id, addOnIds);
    }
  }

  private async handleInvoicePaymentSucceeded(invoice: Stripe.Invoice) {
    const inv = invoice as Stripe.Invoice & {
      subscription?: string | Stripe.Subscription | null;
    };
    const customerId =
      typeof inv.customer === 'string'
        ? inv.customer.trim()
        : inv.customer && typeof inv.customer === 'object'
          ? inv.customer.id?.trim()
          : '';
    if (!customerId) return { processed: false, reason: 'no_customer' };

    const stripeSubId =
      typeof inv.subscription === 'string'
        ? inv.subscription.trim()
        : inv.subscription && typeof inv.subscription === 'object'
          ? inv.subscription.id?.trim()
          : null;

    const periodStart = inv.period_start
      ? new Date(inv.period_start * 1000)
      : undefined;
    const periodEnd = inv.period_end
      ? new Date(inv.period_end * 1000)
      : undefined;

    if (stripeSubId) {
      await this.prisma.subscription.updateMany({
        where: { stripeSubscriptionId: stripeSubId },
        data: {
          status: SubscriptionStatus.ACTIVE,
          ...(periodStart ? { currentPeriodStart: periodStart, startDate: periodStart } : {}),
          ...(periodEnd ? { currentPeriodEnd: periodEnd, endDate: periodEnd } : {}),
        },
      });
      return { processed: true };
    }

    const client = await this.prisma.client.findFirst({
      where: { stripeCustomerId: customerId },
      select: { id: true },
    });
    if (!client) return { processed: false, reason: 'client_not_found' };

    await this.prisma.subscription.updateMany({
      where: { clientId: client.id },
      data: {
        status: SubscriptionStatus.ACTIVE,
        ...(periodStart ? { currentPeriodStart: periodStart, startDate: periodStart } : {}),
        ...(periodEnd ? { currentPeriodEnd: periodEnd, endDate: periodEnd } : {}),
      },
    });
    return { processed: true };
  }

  async handleWebhookEvent(payload: {
    rawBody?: Buffer;
    signature?: string;
    body?: unknown;
  }) {
    const cfg = await this.platformConfig.getResolvedConfig();
    if (!cfg.secretKey.startsWith('sk_')) {
      return { processed: false, reason: 'stripe_not_configured' };
    }

    const stripe = await this.stripeClient();
    let event: Stripe.Event;
    if (payload.rawBody && payload.signature && cfg.webhookSecret) {
      event = stripe.webhooks.constructEvent(
        payload.rawBody,
        payload.signature,
        cfg.webhookSecret,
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
      const data = event.data.object as Stripe.Checkout.Session;
      const clientId = data.metadata?.clientId;
      const planId = data.metadata?.planId;
      const cycle = data.metadata?.billingCycle ?? 'MONTHLY';
      if (!clientId || !planId)
        return { processed: false, reason: 'metadata_missing' };

      if (data.mode === 'setup') {
        const session = await stripe.checkout.sessions.retrieve(data.id!, {
          expand: ['setup_intent'],
        });
        await this.createManagedSubscriptionFromSetupSession(session);
        return { processed: true };
      }

      await this.applyCheckoutSubscriptionActivation({
        clientId,
        planId,
        billingCycle: cycle as BillingCycle,
        stripeSubscriptionId:
          typeof data.subscription === 'string' ? data.subscription : null,
      });
      return { processed: true };
    }

    if (event.type === 'invoice.payment_succeeded') {
      return this.handleInvoicePaymentSucceeded(
        event.data.object as Stripe.Invoice,
      );
    }

    if (event.type === 'invoice.payment_failed') {
      const invoice = event.data.object as Stripe.Invoice;
      const customerId =
        typeof invoice.customer === 'string' ? invoice.customer : null;
      if (customerId?.trim()) {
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
      const sub = event.data.object as Stripe.Subscription & {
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
