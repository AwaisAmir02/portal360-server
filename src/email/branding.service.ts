import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import type { EmailBranding } from './email-branding.interface';

const BRANDING_CACHE_TTL_SEC = 120;
const BRANDING_CACHE_PREFIX = 'branding:email';

/** Default Portal 360 platform branding used when a tenant has no custom branding. */
const DEFAULT_PRIMARY_COLOR = '#4f46e5';

/**
 * Centralized tenant branding resolver for outgoing emails.
 *
 * Usage: inject into {@link EmailService} and call {@link resolveBranding} before
 * rendering any email template. Results are cached in Redis for 120 seconds and
 * invalidated automatically when client branding is updated.
 */
@Injectable()
export class BrandingService {
  private readonly logger = new Logger(BrandingService.name);
  private readonly portalLogoUrl: string;
  private readonly portalName = 'Portal360';

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {
    this.portalLogoUrl =
      this.config.get<string>('email.portalLogoUrl')?.trim() ||
      'https://res.cloudinary.com/dpz0exww7/image/upload/v1778464172/b3n4jj4hrzycpv915e4e.png';
  }

  /**
   * Resolve the branding to use for an outgoing email.
   *
   * @param clientId - Optional tenant ID. When omitted or invalid, Portal 360
   *                   platform defaults are returned automatically.
   * @returns Fully-populated {@link EmailBranding} object — never throws.
   */
  async resolveBranding(clientId?: string | null): Promise<EmailBranding> {
    if (!clientId?.trim()) {
      return this.defaultBranding();
    }

    const cacheKey = `${BRANDING_CACHE_PREFIX}:${clientId}`;
    try {
      const cached = await this.redis.cacheGet<EmailBranding>(cacheKey);
      if (cached) return cached;
    } catch {
      /* Redis unavailable — fall through to DB */
    }

    try {
      const client = await this.prisma.client.findUnique({
        where: { id: clientId },
        select: { name: true, tradingName: true, logo: true },
      });

      if (!client) {
        return this.defaultBranding();
      }

      const orgName =
        client.tradingName?.trim() || client.name?.trim() || this.portalName;
      const logoUrl = this.safeHttpsUrl(client.logo);

      const branding: EmailBranding = {
        organizationName: orgName,
        organizationLogoUrl: logoUrl,
        primaryColor: DEFAULT_PRIMARY_COLOR,
        footerLine: `Sent by ${orgName} · Powered by ${this.portalName} · do not reply to automated messages`,
        isCustom: true,
      };

      try {
        await this.redis.cacheSet(cacheKey, BRANDING_CACHE_TTL_SEC, branding);
      } catch {
        /* non-fatal — branding resolved even if cache write fails */
      }

      return branding;
    } catch (err) {
      this.logger.warn(`BrandingService: failed to resolve branding for client ${clientId}`, err);
      return this.defaultBranding();
    }
  }

  /**
   * Invalidate the cached branding for a tenant.
   * Call this after any client branding update (logo, name, tradingName).
   */
  async invalidate(clientId: string): Promise<void> {
    const cacheKey = `${BRANDING_CACHE_PREFIX}:${clientId}`;
    try {
      await this.redis.del(cacheKey);
    } catch {
      /* non-fatal */
    }
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private defaultBranding(): EmailBranding {
    return {
      organizationName: this.portalName,
      organizationLogoUrl: this.safeHttpsUrl(this.portalLogoUrl),
      primaryColor: DEFAULT_PRIMARY_COLOR,
      footerLine: `Sent by ${this.portalName} · do not reply to automated messages`,
      isCustom: false,
    };
  }

  private safeHttpsUrl(url: string | null | undefined): string | null {
    const t = url?.trim() ?? '';
    if (!t) return null;
    if (!t.startsWith('https://') && !t.startsWith('http://')) return null;
    if (/[<>"']/.test(t)) return null;
    return t;
  }
}
