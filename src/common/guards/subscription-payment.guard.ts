import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SubscriptionStatus, UserRole } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * When Stripe is configured, paid workspaces must complete Checkout (subscription gets
 * `stripeSubscriptionId`) before other API routes are allowed.
 */
@Injectable()
export class SubscriptionPaymentGuard implements CanActivate {
  private static readonly allowPaths = new Set([
    '/api/auth/logout',
    '/api/users/me',
    '/api/client/me',
    '/api/billing/subscription',
    '/api/billing/plans',
    '/api/billing/addons',
    '/api/billing/stripe/checkout-session',
    '/api/billing/stripe/sync-checkout-session',
    '/api/billing/add-addon',
    '/api/billing/remove-addon',
  ]);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  canActivate(context: ExecutionContext): Promise<boolean> {
    return this.verify(context);
  }

  private async verify(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
      originalUrl?: string;
      url?: string;
    }>();
    const user = req.user;
    if (!user) {
      return true;
    }
    if (user.role === UserRole.ADMIN) {
      return true;
    }
    if (!user.clientId) {
      return true;
    }

    const secret = (this.config.get<string>('stripe.secretKey') ?? '').trim();
    if (!secret || !secret.startsWith('sk_')) {
      return true;
    }

    const path = this.pathOnly(req.originalUrl ?? req.url ?? '');
    if (SubscriptionPaymentGuard.allowPaths.has(path)) {
      return true;
    }

    const row = await this.prisma.subscription.findUnique({
      where: { clientId: user.clientId },
      select: {
        status: true,
        stripeSubscriptionId: true,
        plan: { select: { priceCents: true } },
      },
    });
    if (!row) {
      return true;
    }
    if (!row.plan || row.plan.priceCents === 0) {
      return true;
    }
    // Migrated / manually activated tenants (Mongo → Postgres) may lack Stripe IDs.
    if (row.status === SubscriptionStatus.ACTIVE) {
      return true;
    }
    const sid = row.stripeSubscriptionId?.trim();
    if (sid) {
      return true;
    }

    throw new ForbiddenException({
      statusCode: 403,
      message:
        'This workspace is on a paid plan. Complete card checkout in Stripe before using the app.',
      code: 'STRIPE_CHECKOUT_REQUIRED',
    });
  }

  private pathOnly(raw: string): string {
    const q = raw.indexOf('?');
    const path = (q >= 0 ? raw.slice(0, q) : raw) || '';
    if (path.length > 1 && path.endsWith('/')) {
      return path.replace(/\/+$/, '');
    }
    return path;
  }
}
