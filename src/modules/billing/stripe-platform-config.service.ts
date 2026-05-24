import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';

export const PLATFORM_STRIPE_CONFIG_CMS_KEY = 'platform_stripe_config_v1';

export type StripePlatformConfig = {
  secretKey: string;
  publishableKey: string;
  webhookSecret: string;
  mode: 'test' | 'live';
  updatedAt?: string;
};

export type StripePlatformConfigPublic = {
  publishableKey: string;
  mode: 'test' | 'live';
  configured: boolean;
  secretKeyMasked: string;
  webhookSecretMasked: string;
  updatedAt?: string;
};

@Injectable()
export class StripePlatformConfigService {
  private readonly logger = new Logger(StripePlatformConfigService.name);
  private cache: StripePlatformConfig | null = null;
  private cacheAt = 0;
  private readonly cacheTtlMs = 30_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private envFallback(): StripePlatformConfig {
    return {
      secretKey: (
        this.config.get<string>('stripe.secretKey') ??
        process.env.STRIPE_SECRET_KEY ??
        ''
      ).trim(),
      publishableKey: (
        this.config.get<string>('stripe.publishableKey') ??
        process.env.STRIPE_PUBLISHABLE_KEY ??
        ''
      ).trim(),
      webhookSecret: (
        this.config.get<string>('stripe.webhookSecret') ??
        process.env.STRIPE_WEBHOOK_SECRET ??
        ''
      ).trim(),
      mode:
        (this.config.get<string>('stripe.mode') ??
          process.env.STRIPE_MODE ??
          'test') === 'live'
          ? 'live'
          : 'test',
    };
  }

  private parseStored(body: string): Partial<StripePlatformConfig> | null {
    try {
      const raw = JSON.parse(body) as Record<string, unknown>;
      return {
        secretKey:
          typeof raw.secretKey === 'string' ? raw.secretKey.trim() : undefined,
        publishableKey:
          typeof raw.publishableKey === 'string'
            ? raw.publishableKey.trim()
            : undefined,
        webhookSecret:
          typeof raw.webhookSecret === 'string'
            ? raw.webhookSecret.trim()
            : undefined,
        mode: raw.mode === 'live' ? 'live' : raw.mode === 'test' ? 'test' : undefined,
        updatedAt:
          typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
      };
    } catch {
      this.logger.warn('Invalid platform_stripe_config_v1 JSON in CmsContent');
      return null;
    }
  }

  private maskSecret(value: string, prefixLen = 7): string {
    const v = value.trim();
    if (!v) return '';
    if (v.length <= prefixLen + 4) return '••••••••';
    return `${v.slice(0, prefixLen)}••••••••`;
  }

  async getResolvedConfig(force = false): Promise<StripePlatformConfig> {
    const now = Date.now();
    if (!force && this.cache && now - this.cacheAt < this.cacheTtlMs) {
      return this.cache;
    }

    const env = this.envFallback();
    const row = await this.prisma.cmsContent.findFirst({
      where: { clientId: null, key: PLATFORM_STRIPE_CONFIG_CMS_KEY },
      select: { body: true },
    });

    const stored = row?.body ? this.parseStored(row.body) : null;
    const resolved: StripePlatformConfig = {
      secretKey: stored?.secretKey || env.secretKey,
      publishableKey: stored?.publishableKey || env.publishableKey,
      webhookSecret: stored?.webhookSecret || env.webhookSecret,
      mode: stored?.mode ?? env.mode,
      updatedAt: stored?.updatedAt,
    };

    this.cache = resolved;
    this.cacheAt = now;
    return resolved;
  }

  async getPublicView(): Promise<StripePlatformConfigPublic> {
    const cfg = await this.getResolvedConfig();
    const configured = Boolean(
      cfg.secretKey.startsWith('sk_') && cfg.publishableKey.startsWith('pk_'),
    );
    return {
      publishableKey: cfg.publishableKey,
      mode: cfg.mode,
      configured,
      secretKeyMasked: this.maskSecret(cfg.secretKey),
      webhookSecretMasked: this.maskSecret(cfg.webhookSecret, 6),
      updatedAt: cfg.updatedAt,
    };
  }

  async upsertConfig(
    patch: Partial<StripePlatformConfig>,
  ): Promise<StripePlatformConfigPublic> {
    const current = await this.getResolvedConfig(true);
    const next: StripePlatformConfig = {
      secretKey: patch.secretKey?.trim() || current.secretKey,
      publishableKey: patch.publishableKey?.trim() || current.publishableKey,
      webhookSecret: patch.webhookSecret?.trim() || current.webhookSecret,
      mode: patch.mode === 'live' ? 'live' : patch.mode === 'test' ? 'test' : current.mode,
      updatedAt: new Date().toISOString(),
    };

    const body = JSON.stringify(next);
    const existing = await this.prisma.cmsContent.findFirst({
      where: { clientId: null, key: PLATFORM_STRIPE_CONFIG_CMS_KEY },
      select: { id: true },
    });

    if (existing) {
      await this.prisma.cmsContent.update({
        where: { id: existing.id },
        data: { body, title: 'Platform Stripe config', isActive: true },
      });
    } else {
      await this.prisma.cmsContent.create({
        data: {
          clientId: null,
          key: PLATFORM_STRIPE_CONFIG_CMS_KEY,
          title: 'Platform Stripe config',
          body,
          isActive: true,
        },
      });
    }

    this.cache = next;
    this.cacheAt = Date.now();
    return this.getPublicView();
  }
}
