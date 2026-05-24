import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AddOn, Plan } from '@prisma/client';
import Stripe from 'stripe';
import { PrismaService } from '../../prisma/prisma.service';
import { StripePlatformConfigService } from './stripe-platform-config.service';

type PlanStripeMeta = {
  productId?: string;
  priceId?: string;
  monthlyPriceId?: string;
  annualPriceId?: string;
};

type AddonStripeMeta = {
  productId?: string;
  priceId?: string;
};

@Injectable()
export class StripeCatalogSyncService {
  private readonly logger = new Logger(StripeCatalogSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly platformConfig: StripePlatformConfigService,
  ) {}

  private async stripeClient(): Promise<Stripe> {
    const cfg = await this.platformConfig.getResolvedConfig();
    if (!cfg.secretKey.startsWith('sk_')) {
      throw new BadRequestException(
        'Stripe secret key is not configured (admin Settings or STRIPE_SECRET_KEY env)',
      );
    }
    return new Stripe(cfg.secretKey, {
      apiVersion: '2025-02-24.acacia' as Stripe.LatestApiVersion,
    });
  }

  private planLimits(plan: Pick<Plan, 'limits'>): Record<string, unknown> {
    return ((plan.limits ?? {}) as Record<string, unknown>) ?? {};
  }

  private planStripeMeta(plan: Pick<Plan, 'limits'>): PlanStripeMeta {
    const stripe = (this.planLimits(plan).stripe ?? {}) as PlanStripeMeta;
    return stripe ?? {};
  }

  private addonStripeMeta(addon: Pick<AddOn, 'metadata'>): AddonStripeMeta {
    const meta = ((addon.metadata ?? {}) as Record<string, unknown>) ?? {};
    return (meta.stripe ?? {}) as AddonStripeMeta;
  }

  private currencyFromPlan(plan: Pick<Plan, 'limits'>): string {
    const limits = this.planLimits(plan);
    const raw =
      typeof limits.currency === 'string' ? limits.currency.trim() : 'aud';
    return (raw || 'aud').toLowerCase();
  }

  private async ensureProduct(
    stripe: Stripe,
    params: {
      existingProductId?: string;
      name: string;
      description?: string | null;
      metadata: Record<string, string>;
    },
  ): Promise<string> {
    const existing = params.existingProductId?.trim();
    if (existing) {
      try {
        await stripe.products.update(existing, {
          name: params.name,
          description: params.description ?? undefined,
          metadata: params.metadata,
          active: true,
        });
        return existing;
      } catch (err) {
        this.logger.warn(
          `Stripe product ${existing} update failed, creating new: ${String(err)}`,
        );
      }
    }

    const product = await stripe.products.create({
      name: params.name,
      description: params.description ?? undefined,
      metadata: params.metadata,
    });
    return product.id;
  }

  private async ensureRecurringPrice(
    stripe: Stripe,
    params: {
      existingPriceId?: string;
      productId: string;
      unitAmount: number;
      currency: string;
      interval: 'month' | 'year';
      metadata: Record<string, string>;
    },
  ): Promise<string> {
    const existing = params.existingPriceId?.trim();
    if (existing) {
      try {
        const price = await stripe.prices.retrieve(existing);
        const sameAmount = price.unit_amount === params.unitAmount;
        const sameInterval = price.recurring?.interval === params.interval;
        if (sameAmount && sameInterval && price.product === params.productId) {
          return existing;
        }
      } catch {
        /* create fresh price */
      }
    }

    const price = await stripe.prices.create({
      product: params.productId,
      unit_amount: params.unitAmount,
      currency: params.currency,
      recurring: { interval: params.interval },
      metadata: params.metadata,
    });
    return price.id;
  }

  async syncPlanById(planId: string) {
    const plan = await this.prisma.plan.findUnique({ where: { id: planId } });
    if (!plan) throw new BadRequestException('Plan not found');
    return this.syncPlan(plan);
  }

  async syncPlan(plan: Plan) {
    if (plan.monthlyPrice <= 0 && plan.annualPrice <= 0) {
      return { synced: false, reason: 'free_plan' as const, planId: plan.id };
    }

    const stripe = await this.stripeClient();
    const currency = this.currencyFromPlan(plan);
    const existing = this.planStripeMeta(plan);

    const productId = await this.ensureProduct(stripe, {
      existingProductId: existing.productId,
      name: plan.name,
      description: plan.description,
      metadata: {
        portal360PlanId: plan.id,
        portal360PlanCode: plan.code,
      },
    });

    let monthlyPriceId = existing.monthlyPriceId ?? existing.priceId;
    let annualPriceId = existing.annualPriceId;

    if (plan.monthlyPrice > 0) {
      monthlyPriceId = await this.ensureRecurringPrice(stripe, {
        existingPriceId: monthlyPriceId,
        productId,
        unitAmount: plan.monthlyPrice,
        currency,
        interval: 'month',
        metadata: { portal360PlanId: plan.id, billingCycle: 'MONTHLY' },
      });
    }

    if (plan.annualPrice > 0) {
      annualPriceId = await this.ensureRecurringPrice(stripe, {
        existingPriceId: annualPriceId,
        productId,
        unitAmount: plan.annualPrice,
        currency,
        interval: 'year',
        metadata: { portal360PlanId: plan.id, billingCycle: 'YEARLY' },
      });
    }

    const defaultPriceId = monthlyPriceId ?? annualPriceId ?? existing.priceId;
    const nextLimits = {
      ...this.planLimits(plan),
      currency,
      stripe: {
        ...existing,
        productId,
        priceId: defaultPriceId,
        monthlyPriceId: monthlyPriceId ?? null,
        annualPriceId: annualPriceId ?? null,
      },
    };

    await this.prisma.plan.update({
      where: { id: plan.id },
      data: { limits: nextLimits as never },
    });

    return {
      synced: true as const,
      planId: plan.id,
      productId,
      monthlyPriceId: monthlyPriceId ?? null,
      annualPriceId: annualPriceId ?? null,
      priceId: defaultPriceId ?? null,
    };
  }

  async syncAddonById(addonId: string) {
    const addon = await this.prisma.addOn.findUnique({ where: { id: addonId } });
    if (!addon) throw new BadRequestException('Add-on not found');
    return this.syncAddon(addon);
  }

  async syncAddon(addon: AddOn) {
    if (addon.price <= 0) {
      return { synced: false, reason: 'free_addon' as const, addonId: addon.id };
    }

    const stripe = await this.stripeClient();
    const existing = this.addonStripeMeta(addon);

    const productId = await this.ensureProduct(stripe, {
      existingProductId: existing.productId,
      name: addon.name,
      description: addon.description,
      metadata: {
        portal360AddonId: addon.id,
        portal360AddonCode: addon.code,
      },
    });

    const priceId = await this.ensureRecurringPrice(stripe, {
      existingPriceId: existing.priceId,
      productId,
      unitAmount: addon.price,
      currency: 'aud',
      interval: 'month',
      metadata: { portal360AddonId: addon.id },
    });

    const meta = ((addon.metadata ?? {}) as Record<string, unknown>) ?? {};
    await this.prisma.addOn.update({
      where: { id: addon.id },
      data: {
        metadata: {
          ...meta,
          stripe: { ...existing, productId, priceId },
        } as never,
      },
    });

    return { synced: true as const, addonId: addon.id, productId, priceId };
  }
}
