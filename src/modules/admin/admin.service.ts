import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { CreateAddonDto } from './dto/create-addon.dto';
import { CreatePlanDto } from './dto/create-plan.dto';
import { UpsertCmsContentDto } from './dto/upsert-cms-content.dto';
import { UpdateAddonDto } from './dto/update-addon.dto';
import { UpdatePlanDto } from './dto/update-plan.dto';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Sends test Socket.IO notifications (`notification` event) to every active user.
   * Does not persist rows in `notification` table (WS-only smoke test).
   */
  async sendTestNotificationsToAllUsers(countPerUser?: number) {
    const n = Math.min(15, Math.max(5, countPerUser ?? 8));
    const users = await this.prisma.user.findMany({
      where: { isActive: true },
      select: { id: true, email: true },
    });
    let published = 0;
    for (const u of users) {
      for (let i = 1; i <= n; i++) {
        await this.redis.publishWs({
          event: 'notification',
          userId: u.id,
          payload: {
            title: `Test ${i}/${n}`,
            body: `Portal360 test ping — ${u.email}`,
            event: 'notification',
            meta: { test: true, index: i, total: n },
          },
        });
        published += 1;
      }
    }
    return {
      users: users.length,
      countPerUser: n,
      published,
    };
  }

  listClients() {
    return this.prisma.client.findMany({
      orderBy: { createdAt: 'desc' },
      include: { subscription: { include: { plan: true } }, owner: true },
      take: 500,
    });
  }

  listUsers() {
    return this.prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  listSubscriptions() {
    return this.prisma.subscription.findMany({
      orderBy: { createdAt: 'desc' },
      include: { plan: true, client: true },
      take: 500,
    });
  }

  async dashboard() {
    const [totalUsers, totalClients, subs, totalRevenueAgg] = await Promise.all(
      [
        this.prisma.user.count(),
        this.prisma.client.count(),
        this.prisma.subscription.groupBy({
          by: ['status'],
          _count: { _all: true },
        }),
        this.prisma.subscription.findMany({
          where: { status: 'ACTIVE' },
          include: { plan: true, addOns: { include: { addOn: true } } },
        }),
      ],
    );
    const activeSubscriptions =
      subs.find((s) => s.status === 'ACTIVE')?._count._all ?? 0;
    const expiredSubscriptions =
      subs.find((s) => s.status === 'EXPIRED')?._count._all ?? 0;
    const totalRevenue = totalRevenueAgg.reduce((sum, s) => {
      const planPrice =
        s.billingCycle === 'YEARLY' ? s.plan.annualPrice : s.plan.monthlyPrice;
      const addons = s.addOns.reduce(
        (a, item) => a + item.addOn.price * item.quantity,
        0,
      );
      return sum + planPrice + addons;
    }, 0);

    return {
      totalUsers,
      totalClients,
      totalRevenue,
      activeSubscriptions,
      expiredSubscriptions,
    };
  }

  async revenue() {
    const active = await this.prisma.subscription.findMany({
      where: { status: 'ACTIVE' },
      include: { plan: true, addOns: { include: { addOn: true } } },
    });
    const totalRevenue = active.reduce((sum, s) => {
      const planPrice =
        s.billingCycle === 'YEARLY' ? s.plan.annualPrice : s.plan.monthlyPrice;
      const addons = s.addOns.reduce(
        (a, item) => a + item.addOn.price * item.quantity,
        0,
      );
      return sum + planPrice + addons;
    }, 0);
    return {
      totalRevenue,
      currency: 'USD',
      activeSubscriptions: active.length,
    };
  }

  listPlans() {
    return this.prisma.plan.findMany({ orderBy: { monthlyPrice: 'asc' } });
  }

  createPlan(dto: CreatePlanDto) {
    return this.prisma.plan.create({
      data: {
        code: dto.code.trim().toLowerCase(),
        name: dto.name.trim(),
        description: dto.description?.trim(),
        monthlyPrice: dto.monthlyPrice,
        annualPrice: dto.annualPrice,
        launchPriceMonthly: dto.monthlyPrice,
        launchPriceAnnual: dto.annualPrice,
        discountPercentage: 0,
        priceCents: dto.monthlyPrice,
        limits: dto.limits as any,
      },
    });
  }

  updatePlan(id: string, dto: UpdatePlanDto) {
    const nextMonthly = dto.monthlyPrice;
    return this.prisma.plan.update({
      where: { id },
      data: {
        code: dto.code?.trim().toLowerCase(),
        name: dto.name?.trim(),
        description: dto.description?.trim(),
        monthlyPrice: dto.monthlyPrice,
        annualPrice: dto.annualPrice,
        ...(nextMonthly !== undefined ? { priceCents: nextMonthly } : {}),
        limits: dto.limits as any,
      },
    });
  }

  deletePlan(id: string) {
    return this.prisma.plan.delete({ where: { id } });
  }

  listAddons() {
    return this.prisma.addOn.findMany({ orderBy: { price: 'asc' } });
  }

  createAddon(dto: CreateAddonDto) {
    const code =
      dto.code?.trim().toLowerCase() ??
      dto.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_');
    return this.prisma.addOn.create({
      data: {
        code,
        name: dto.name.trim(),
        price: dto.price,
        unit: dto.unit.trim(),
        description: dto.description?.trim(),
        isActive: true,
        planId: dto.planId?.trim(),
      },
    });
  }

  updateAddon(id: string, dto: UpdateAddonDto) {
    return this.prisma.addOn.update({
      where: { id },
      data: {
        code: dto.code?.trim().toLowerCase(),
        name: dto.name?.trim(),
        price: dto.price,
        unit: dto.unit?.trim(),
        description: dto.description?.trim(),
        planId: dto.planId?.trim(),
      },
    });
  }

  deleteAddon(id: string) {
    return this.prisma.addOn.delete({ where: { id } });
  }

  listCmsContents() {
    return this.prisma.cmsContent.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
  }

  async upsertCmsContent(dto: UpsertCmsContentDto) {
    const key = dto.key.trim();
    const existing = await this.prisma.cmsContent.findFirst({
      where: { clientId: dto.clientId ?? null, key },
    });
    if (!existing) {
      return this.prisma.cmsContent.create({
        data: {
          clientId: dto.clientId ?? null,
          key,
          title: dto.title.trim(),
          body: dto.body,
          isActive: dto.isActive ?? true,
        },
      });
    }
    return this.prisma.cmsContent.update({
      where: { id: existing.id },
      data: {
        title: dto.title.trim(),
        body: dto.body,
        isActive: dto.isActive ?? true,
      },
    });
  }

  deleteCmsContent(id: string) {
    return this.prisma.cmsContent.delete({ where: { id } });
  }
}
