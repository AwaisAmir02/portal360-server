import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { SubscriptionStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { QUEUE_EMAIL } from '../../queue/queue.constants';
import type { EmailJobData } from '../../queue/processors/email.processor';
import { AddAddonDto } from './dto/add-addon.dto';
import { RemoveAddonDto } from './dto/remove-addon.dto';
import { SelectPlanDto } from './dto/select-plan.dto';
import { CreateCheckoutSessionDto } from './dto/create-checkout-session.dto';
import { StripeBillingService } from './stripe-billing.service';
import { StripeCatalogSyncService } from './stripe-catalog-sync.service';
import { StripePlatformConfigService } from './stripe-platform-config.service';
import { IntegrationOffboardingService } from '../integrations/integration-offboarding.service';
import type { UpdateStripePlatformConfigDto } from './dto/update-stripe-platform-config.dto';

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeBilling: StripeBillingService,
    private readonly stripeCatalogSync: StripeCatalogSyncService,
    private readonly stripePlatformConfig: StripePlatformConfigService,
    private readonly integrationOffboarding: IntegrationOffboardingService,
    @Optional()
    @InjectQueue(QUEUE_EMAIL)
    private readonly emailQueue?: Queue<EmailJobData>,
  ) {}

  listPlans() {
    return this.prisma.plan.findMany({
      orderBy: { monthlyPrice: 'asc' },
      include: { features: true },
    });
  }

  listAddons() {
    return this.prisma.addOn.findMany({
      where: { isActive: true },
      orderBy: { price: 'asc' },
    });
  }

  async getSubscription(actor: AuthenticatedUser) {
    if (!actor.clientId) {
      throw new ForbiddenException('Billing is scoped to a client tenant');
    }
    const sub = await this.prisma.subscription.findUnique({
      where: { clientId: actor.clientId },
      include: {
        plan: { include: { features: true } },
        addOns: { include: { addOn: true } },
      },
    });
    if (!sub) {
      throw new NotFoundException('No subscription for this client');
    }
    return sub;
  }

  async getUsage(actor: AuthenticatedUser) {
    if (!actor.clientId) {
      throw new ForbiddenException('Usage is scoped to a client tenant');
    }
    return this.prisma.usage.findMany({
      where: { clientId: actor.clientId },
      orderBy: { periodStart: 'desc' },
      take: 50,
    });
  }

  async selectPlan(actor: AuthenticatedUser, dto: SelectPlanDto) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only client owner can change subscription');
    }
    if (!actor.clientId) {
      throw new ForbiddenException('Billing is scoped to a client tenant');
    }
    const plan = await this.prisma.plan.findUnique({
      where: { id: dto.planId.trim() },
    });
    if (!plan) {
      throw new NotFoundException('Plan not found');
    }
    const now = new Date();
    const periodEnd = new Date(now);
    if (dto.billingCycle === 'YEARLY')
      periodEnd.setUTCFullYear(periodEnd.getUTCFullYear() + 1);
    else periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
    const status =
      plan.monthlyPrice === 0
        ? SubscriptionStatus.ACTIVE
        : SubscriptionStatus.ACTIVE;

    const subscription = await this.prisma.subscription.update({
      where: { clientId: actor.clientId },
      data: {
        planId: plan.id,
        billingCycle: dto.billingCycle,
        status,
        startDate: now,
        endDate: periodEnd,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      },
      include: {
        plan: true,
        client: { include: { owner: true } },
        addOns: { include: { addOn: true } },
      },
    });
    if (this.emailQueue) {
      await this.emailQueue.add('plan_upgrade_confirmation', {
        to: subscription.client.owner.email,
        subject: 'Plan updated successfully',
        template: 'plan_upgrade_confirmation',
        payload: {
          planName: subscription.plan.name,
          billingCycle: subscription.billingCycle,
          endDate: subscription.endDate.toISOString(),
        },
      });
    }
    return subscription;
  }

  async addAddon(actor: AuthenticatedUser, dto: AddAddonDto) {
    if (actor.role !== UserRole.USER || !actor.clientId) {
      throw new ForbiddenException('Only client owner can manage add-ons');
    }
    const subscription = await this.prisma.subscription.findUnique({
      where: { clientId: actor.clientId },
    });
    if (!subscription) throw new NotFoundException('Subscription not found');
    const addon = await this.prisma.addOn.findUnique({
      where: { id: dto.addOnId.trim() },
    });
    if (!addon) throw new NotFoundException('Add-on not found');
    await this.prisma.subscriptionAddOn.upsert({
      where: {
        subscriptionId_addOnId: {
          subscriptionId: subscription.id,
          addOnId: addon.id,
        },
      },
      create: {
        subscriptionId: subscription.id,
        addOnId: addon.id,
        quantity: dto.quantity,
      },
      update: { quantity: dto.quantity },
    });
    return this.getSubscription(actor);
  }

  async createCheckoutSession(
    actor: AuthenticatedUser,
    dto: CreateCheckoutSessionDto,
  ) {
    if (actor.role !== UserRole.USER || !actor.clientId) {
      throw new ForbiddenException(
        'Only client owner can create checkout session',
      );
    }
    return this.stripeBilling.createCheckoutSession(actor.clientId, dto);
  }

  async syncCheckoutSession(
    actor: AuthenticatedUser,
    dto: { sessionId: string },
  ) {
    if (actor.role !== UserRole.USER || !actor.clientId) {
      throw new ForbiddenException(
        'Only client owner can sync checkout session',
      );
    }
    return this.stripeBilling.syncCheckoutSessionForClient(
      actor.clientId,
      dto.sessionId.trim(),
    );
  }

  async stripeWebhook(event: {
    rawBody?: Buffer;
    signature?: string;
    body?: unknown;
  }) {
    return this.stripeBilling.handleWebhookEvent(event);
  }

  getStripePlatformConfig() {
    return this.stripePlatformConfig.getPublicView();
  }

  updateStripePlatformConfig(dto: UpdateStripePlatformConfigDto) {
    return this.stripePlatformConfig.upsertConfig(dto);
  }

  syncStripePlan(planId: string) {
    return this.stripeCatalogSync.syncPlanById(planId.trim());
  }

  syncStripeAddon(addonId: string) {
    return this.stripeCatalogSync.syncAddonById(addonId.trim());
  }

  async removeAddon(actor: AuthenticatedUser, dto: RemoveAddonDto) {
    if (actor.role !== UserRole.USER || !actor.clientId) {
      throw new ForbiddenException('Only client owner can manage add-ons');
    }
    const subscription = await this.prisma.subscription.findUnique({
      where: { clientId: actor.clientId },
    });
    if (!subscription) throw new NotFoundException('Subscription not found');
    await this.prisma.subscriptionAddOn.deleteMany({
      where: {
        subscriptionId: subscription.id,
        addOnId: dto.addOnId.trim(),
      },
    });
    return this.getSubscription(actor);
  }

  async processExpiryJobs() {
    const now = new Date();
    const soon = new Date(now);
    soon.setUTCDate(soon.getUTCDate() + 3);

    const [expiringSoon, expired] = await Promise.all([
      this.prisma.subscription.findMany({
        where: {
          status: SubscriptionStatus.ACTIVE,
          endDate: { lte: soon, gt: now },
        },
        include: { client: { include: { owner: true } }, plan: true },
      }),
      this.prisma.subscription.findMany({
        where: {
          status: SubscriptionStatus.ACTIVE,
          endDate: { lte: now },
        },
        include: { client: { include: { owner: true } }, plan: true },
      }),
    ]);

    for (const sub of expired) {
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.EXPIRED },
      });
      await this.integrationOffboarding.onSubscriptionEnded(
        sub.clientId,
        'subscription_expired',
      );
      if (this.emailQueue) {
        await this.emailQueue.add('subscription_expired', {
          to: sub.client.owner.email,
          subject: 'Subscription expired',
          template: 'subscription_expired',
          payload: { planName: sub.plan.name, expiredAt: now.toISOString() },
        });
      }
    }

    if (this.emailQueue) {
      for (const sub of expiringSoon) {
        await this.emailQueue.add('subscription_expiring_soon', {
          to: sub.client.owner.email,
          subject: 'Subscription expiring soon',
          template: 'subscription_expiring_soon',
          payload: {
            planName: sub.plan.name,
            endDate: sub.endDate.toISOString(),
          },
        });
      }
    }

    return { expiringSoon: expiringSoon.length, expired: expired.length };
  }
}
