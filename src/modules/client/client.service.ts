import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  StoredAssetResourceType,
  SubscriptionStatus,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { slugify } from '../../common/utils/slug.util';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { StorageService } from '../../storage/storage.service';
import { BrandingService } from '../../email/branding.service';
import { StripePlatformConfigService } from '../billing/stripe-platform-config.service';
import { CreateClientDto } from './dto/create-client.dto';
import { UpdateClientDto } from './dto/update-client.dto';

const CLIENT_ME_CACHE_TTL_SEC = 60;

export function clientMeCacheKey(clientId: string): string {
  return `client:me:${clientId}`;
}

function hasValidStripeSubscription(
  stripeSubscriptionId: string | null | undefined,
): boolean {
  const id =
    typeof stripeSubscriptionId === 'string'
      ? stripeSubscriptionId.trim()
      : '';
  if (!id) return false;
  if (id.startsWith('sub_')) return true;
  // Setup-mode Checkout: card saved; subscription id may be pending (Stripe fallback).
  if (id.startsWith('setup:')) return true;
  // Legacy Mongo import: active billing without Stripe subscription row in v1.
  if (id.startsWith('legacy:')) return true;
  return false;
}

function isPaidSubscriptionPlan(plan: {
  priceCents?: number | null;
  monthlyPrice?: number | null;
  annualPrice?: number | null;
} | null | undefined): boolean {
  if (!plan) return false;
  return (
    (plan.priceCents ?? 0) > 0 ||
    (plan.monthlyPrice ?? 0) > 0 ||
    (plan.annualPrice ?? 0) > 0
  );
}

@Injectable()
export class ClientService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly brandingService: BrandingService,
    private readonly stripePlatformConfig: StripePlatformConfigService,
  ) {}

  async getMe(user: AuthenticatedUser) {
    if (!user.clientId) {
      throw new ForbiddenException('No client context for this account');
    }

    const cacheKey = clientMeCacheKey(user.clientId);
    const cached = await this.redis.cacheGet<Record<string, unknown>>(cacheKey);
    if (cached) {
      return cached as Awaited<
        ReturnType<ClientService['withRequiresStripeCheckout']>
      >;
    }

    const client = await this.prisma.client.findUnique({
      where: { id: user.clientId },
      include: {
        owner: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            fullName: true,
            role: true,
          },
        },
        subscription: {
          include: {
            plan: {
              select: {
                id: true,
                code: true,
                name: true,
                priceCents: true,
                monthlyPrice: true,
                annualPrice: true,
                billingInterval: true,
              },
            },
          },
        },
      },
    });
    if (!client) {
      throw new NotFoundException('Client not found');
    }
    // Logo refresh can call Azure Blob on every /client/me — defer so login/dashboard load fast.
    void this.refreshClientLogoInBackground(client.id, client.logo).catch(() => {
      /* non-blocking */
    });
    const payload = await this.withRequiresStripeCheckout(client);
    void this.redis.cacheSet(cacheKey, CLIENT_ME_CACHE_TTL_SEC, payload);
    return payload;
  }

  /** Best-effort logo URL refresh; does not block session/bootstrap APIs. */
  private async refreshClientLogoInBackground(
    clientId: string,
    currentLogo: string | null,
  ): Promise<void> {
    const logo = await this.storage.resolveLiveAssetUrl({
      fileUrl: currentLogo,
      resourceType: StoredAssetResourceType.CLIENT_LOGO,
      resourceId: clientId,
      clientId,
    });
    if (logo !== currentLogo) {
      await this.prisma.client.updateMany({
        where: { id: clientId },
        data: { logo },
      });
    }
  }

  async create(user: AuthenticatedUser, dto: CreateClientDto) {
    if (user.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Only client owners (USER) can create a client',
      );
    }
    if (user.clientId) {
      throw new ConflictException('You already belong to a client');
    }

    const baseSlug = slugify(dto.slug ?? dto.name) || 'client';

    const client = await this.prisma.$transaction(async (tx) => {
      const plan = await tx.plan.findUnique({
        where: { id: dto.planId.trim() },
      });
      if (!plan) {
        throw new BadRequestException('Invalid planId');
      }

      let slug = baseSlug;
      for (
        let n = 0;
        (await tx.client.findUnique({ where: { slug } })) !== null;
        n++
      ) {
        slug = `${baseSlug}-${n + 1}`;
      }

      const now = new Date();
      const periodEnd = new Date(now);
      periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);

      const c = await tx.client.create({
        data: {
          name: dto.name,
          slug,
          ownerId: user.userId,
        },
      });
      await tx.user.update({
        where: { id: user.userId },
        data: { clientId: c.id },
      });
      const subStatus =
        plan.priceCents === 0
          ? SubscriptionStatus.ACTIVE
          : SubscriptionStatus.TRIALING;
      await tx.subscription.create({
        data: {
          clientId: c.id,
          planId: plan.id,
          billingCycle: 'MONTHLY',
          status: subStatus,
          startDate: now,
          endDate: periodEnd,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        },
      });
      return tx.client.findUniqueOrThrow({
        where: { id: c.id },
        include: {
          subscription: { include: { plan: { include: { features: true } } } },
        },
      });
    });

    return await this.withRequiresStripeCheckout(client);
  }

  async updateCompany(actor: AuthenticatedUser, dto: UpdateClientDto) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Only the tenant owner can update company details',
      );
    }
    if (!actor.clientId) {
      throw new ForbiddenException('No client context');
    }
    const existing = await this.prisma.client.findFirst({
      where: { id: actor.clientId, ownerId: actor.userId },
    });
    if (!existing) {
      throw new ForbiddenException(
        'Only the tenant owner can update company details',
      );
    }

    const data: Prisma.ClientUpdateInput = {};
    if (dto.companyName !== undefined) {
      data.name = dto.companyName.trim();
    }
    if (dto.industry !== undefined) {
      data.industry = dto.industry.trim() || null;
    }
    if (dto.companySize !== undefined) {
      data.companySize = dto.companySize.trim() || null;
    }
    if (dto.logo !== undefined) {
      const next = dto.logo.trim();
      if (!next) {
        data.logo = null;
      } else {
        const resolved = await this.storage.resolveInputUrl({
          fileUrl: next,
          fileName: `client-logo-${existing.id}.png`,
          clientId: existing.id,
          ownerUserId: actor.userId,
          resourceType: StoredAssetResourceType.CLIENT_LOGO,
          resourceId: existing.id,
          scope: 'client-logos',
          cloneExistingAsset: true,
        });
        data.logo = resolved.fileUrl;
      }
    }
    if (dto.website !== undefined) {
      data.website = dto.website.trim() || null;
    }
    if (dto.registeredAddressLine1 !== undefined) {
      data.registeredAddressLine1 =
        dto.registeredAddressLine1.trim() || null;
    }
    if (dto.registeredCity !== undefined) {
      data.registeredCity = dto.registeredCity.trim() || null;
    }
    if (dto.registeredState !== undefined) {
      data.registeredState = dto.registeredState.trim() || null;
    }
    if (dto.registeredPostcode !== undefined) {
      data.registeredPostcode = dto.registeredPostcode.trim() || null;
    }
    if (dto.registeredCountry !== undefined) {
      data.registeredCountry = dto.registeredCountry.trim() || null;
    }
    if (dto.companyPhone !== undefined) {
      data.companyPhone = dto.companyPhone.trim() || null;
    }
    if (dto.tradingName !== undefined) {
      data.tradingName = dto.tradingName.trim() || null;
    }

    let updated = await this.prisma.client.update({
      where: { id: existing.id },
      data,
      include: {
        owner: {
          select: {
            id: true,
            email: true,
            fullName: true,
            role: true,
          },
        },
        subscription: { include: { plan: { include: { features: true } } } },
      },
    });

    const addrOk =
      Boolean(updated.registeredAddressLine1?.trim()) &&
      Boolean(updated.registeredCity?.trim()) &&
      Boolean(updated.registeredState?.trim()) &&
      Boolean(updated.registeredPostcode?.trim()) &&
      Boolean(updated.registeredCountry?.trim());
    if (addrOk && !updated.onboardingCompletedAt) {
      updated = await this.prisma.client.update({
        where: { id: existing.id },
        data: { onboardingCompletedAt: new Date() },
        include: {
          owner: {
            select: {
              id: true,
              email: true,
              fullName: true,
              role: true,
            },
          },
          subscription: { include: { plan: { include: { features: true } } } },
        },
      });
    }
    if (
      dto.logo !== undefined &&
      existing.logo &&
      existing.logo !== updated.logo
    ) {
      await this.storage.deactivateAssetByUrl(existing.logo);
    }
    // Bust branding cache so next emails reflect the new name/logo immediately.
    await this.brandingService.invalidate(existing.id);
    await this.redis.del(`client:me:${existing.id}`);
    return await this.withRequiresStripeCheckout(updated);
  }

  async uploadLogo(actor: AuthenticatedUser, file: Express.Multer.File) {
    if (actor.role !== UserRole.USER || !actor.clientId) {
      throw new ForbiddenException(
        'Only the tenant owner can update company details',
      );
    }
    if (!file?.buffer?.length) {
      throw new BadRequestException('File is required');
    }
    const existing = await this.prisma.client.findFirst({
      where: { id: actor.clientId, ownerId: actor.userId },
      select: { id: true, logo: true },
    });
    if (!existing) {
      throw new ForbiddenException(
        'Only the tenant owner can update company details',
      );
    }
    const uploaded = await this.storage.uploadBuffer({
      buffer: file.buffer,
      fileName: file.originalname,
      mimeType: file.mimetype || null,
      clientId: existing.id,
      ownerUserId: actor.userId,
      resourceType: StoredAssetResourceType.CLIENT_LOGO,
      resourceId: existing.id,
      metadata: { source: 'multipart-upload' },
      scope: 'client-logos',
    });
    await this.prisma.client.update({
      where: { id: existing.id },
      data: { logo: uploaded.fileUrl },
    });
    await this.storage.deactivateAssetByUrl(existing.logo);
    // Bust branding cache so next emails use the new logo immediately.
    await this.brandingService.invalidate(existing.id);
    return this.getMe(actor);
  }

  private async withRequiresStripeCheckout<
    T extends {
      subscription?: {
        stripeSubscriptionId?: string | null;
        plan?: {
          priceCents?: number | null;
          monthlyPrice?: number | null;
          annualPrice?: number | null;
        } | null;
      } | null;
    },
  >(client: T): Promise<T & { requiresStripeCheckout: boolean }> {
    const cfg = await this.stripePlatformConfig.getResolvedConfig();
    const stripeConfigured = Boolean(
      cfg.secretKey.startsWith('sk_') && cfg.publishableKey.startsWith('pk_'),
    );
    const sub = client.subscription;
    const stripeSubId = sub?.stripeSubscriptionId;
    const requiresStripeCheckout =
      stripeConfigured &&
      Boolean(sub) &&
      isPaidSubscriptionPlan(sub?.plan ?? null) &&
      !hasValidStripeSubscription(stripeSubId);

    return { ...client, requiresStripeCheckout };
  }
}
