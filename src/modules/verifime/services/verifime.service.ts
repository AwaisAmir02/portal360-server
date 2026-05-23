import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { PrismaService } from '../../../prisma/prisma.service';
import { VERIFICATION_PRICING } from '../constants/verifime-pricing.constants';
import type { CalculatePriceDto } from '../dto/calculate-price.dto';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';

@Injectable()
export class VerifimeService {
  private readonly logger = new Logger(VerifimeService.name);
  private readonly stripe?: Stripe;
  private readonly apiUrl: string;
  private readonly defaultOrgCode: string;

  // ── PAYMENT FEATURE FLAG ─────────────────────────────────────────────────────
  // Set VERIFIME_PAYMENT_ENABLED=true in the environment to re-enable Stripe
  // charging for onboarding fees and per-check payments. When false (default),
  // all payment steps are bypassed while verification flow remains fully active.
  private readonly paymentEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    const key =
      this.config.get<string>('stripe.secretKey') ??
      process.env.STRIPE_SECRET_KEY;
    if (key) {
      this.stripe = new Stripe(key, { apiVersion: '2025-02-24.acacia' as any });
    }
    this.apiUrl =
      process.env.VERIFIME_API_URL ?? 'https://api.stage.verifime.com';
    this.defaultOrgCode = process.env.VERIFIME_ORG_CODE ?? '';
    this.paymentEnabled = process.env.VERIFIME_PAYMENT_ENABLED === 'true';
  }

  isPaymentEnabled(): boolean {
    return this.paymentEnabled;
  }

  // ─── Pricing ─────────────────────────────────────────────────────────────

  async getPricing() {
    let rows = await this.prisma.verifimePricing.findMany({ orderBy: { category: 'asc' } });
    if (rows.length === 0) {
      const seed = Object.entries(VERIFICATION_PRICING).map(([key, val]) => ({
        type: key,
        label: val.label,
        description: (val as any).description ?? '',
        price: (val as any).price ?? null,
        isPOA: (val as any).isPOA ?? false,
        category: val.category,
      }));
      await this.prisma.verifimePricing.createMany({ data: seed });
      rows = await this.prisma.verifimePricing.findMany({ orderBy: { category: 'asc' } });
    }
    return rows;
  }

  async calculatePrice(dto: CalculatePriceDto) {
    const rows = await this.getPricing();
    const priceMap = new Map(rows.map((r) => [r.type, r]));
    const items: { type: string; label: string; price: number; quantity: number; subtotal: number }[] = [];
    const poaItems: { type: string; label: string }[] = [];
    let totalAmount = 0;

    for (const item of dto.verificationTypes) {
      const pricing = priceMap.get(item.type);
      if (!pricing) throw new BadRequestException(`Unknown verification type: ${item.type}`);
      const qty = item.quantity ?? 1;
      if (pricing.isPOA || pricing.price === null) {
        poaItems.push({ type: pricing.type, label: pricing.label });
      } else {
        const subtotal = Number(pricing.price) * qty;
        totalAmount += subtotal;
        items.push({
          type: pricing.type,
          label: pricing.label,
          price: Number(pricing.price),
          quantity: qty,
          subtotal,
        });
      }
    }

    return { items, totalAmount, poaItems };
  }

  // ─── Connection ───────────────────────────────────────────────────────────

  async getConnection(actor: AuthenticatedUser) {
    const clientId = this.requireClientId(actor);
    const conn = await this.prisma.verifimeConnection.findUnique({
      where: { clientId },
      include: { austracProgram: true },
    });
    const riskMapping = conn?.isActive
      ? await this.prisma.verifimeRiskMapping.findUnique({ where: { clientId } })
      : null;

    return {
      isConnected: !!conn?.isActive,
      onboardingStatus: conn?.onboardingStatus ?? null,
      connection: conn
        ? {
            id: conn.id,
            onboardingStatus: conn.onboardingStatus,
            isActive: conn.isActive,
            connectedAt: conn.connectedAt,
            totalOrders: conn.totalOrders,
            totalSpent: conn.totalSpent,
            verifimeOrgCode: conn.verifimeOrgCode,
          }
        : null,
      riskMapping: riskMapping ?? null,
    };
  }

  async requireActiveConnection(clientId: string) {
    const conn = await this.prisma.verifimeConnection.findUnique({ where: { clientId } });
    if (!conn?.isActive) {
      throw new BadRequestException(
        'VerifiMe connection is not active. Complete onboarding first.',
      );
    }
    return conn;
  }

  // ─── Stripe ──────────────────────────────────────────────────────────────

  private getStripe(): Stripe {
    if (!this.stripe) throw new BadRequestException('Stripe is not configured');
    return this.stripe;
  }

  async createPaymentIntent(params: {
    amountCents: number;
    currency: string;
    customerId?: string | null;
    description?: string;
    metadata?: Record<string, string>;
    idempotencyKey: string;
  }): Promise<Stripe.PaymentIntent> {
    const stripe = this.getStripe();
    return stripe.paymentIntents.create(
      {
        amount: params.amountCents,
        currency: params.currency,
        customer: params.customerId ?? undefined,
        description: params.description,
        metadata: params.metadata ?? {},
      },
      { idempotencyKey: params.idempotencyKey },
    );
  }

  async confirmPaymentIntentOffSession(
    paymentIntentId: string,
    paymentMethodId: string,
  ): Promise<Stripe.PaymentIntent> {
    const stripe = this.getStripe();
    return stripe.paymentIntents.confirm(paymentIntentId, {
      payment_method: paymentMethodId,
      off_session: true,
      error_on_requires_action: true,
    });
  }

  async retrievePaymentIntent(id: string): Promise<Stripe.PaymentIntent> {
    return this.getStripe().paymentIntents.retrieve(id);
  }

  async getDefaultPaymentMethod(customerId: string): Promise<string | null> {
    try {
      const customer = await this.getStripe().customers.retrieve(customerId);
      if (customer.deleted) return null;
      return (customer as Stripe.Customer).invoice_settings?.default_payment_method as string | null ?? null;
    } catch {
      return null;
    }
  }

  // ─── VerifiMe external API ────────────────────────────────────────────────

  async sendVerificationInvite(params: {
    orgCode: string;
    email: string;
    referenceId: string;
  }): Promise<string> {
    const url = `${this.apiUrl}/v1/user/invite`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orgCode: params.orgCode,
        email: params.email,
        referenceId: params.referenceId,
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`VerifiMe invite failed (${res.status}): ${text}`);
    }
    const data = (await res.json()) as Record<string, unknown>;
    const inviteId = (data.invitationId ?? data.id ?? '') as string;
    if (!inviteId) throw new Error('VerifiMe invite response missing invitation ID');
    return inviteId;
  }

  async getInviteStatus(inviteId: string): Promise<Record<string, unknown>> {
    const url = `${this.apiUrl}/api/v1/invitations/${inviteId}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`VerifiMe status check failed (${res.status})`);
    return res.json() as Promise<Record<string, unknown>>;
  }

  async forceVerify(inviteId: string): Promise<void> {
    const url = `${this.apiUrl}/v1/user/force-verify/${inviteId}`;
    const res = await fetch(url, { method: 'POST' });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Force verify failed (${res.status}): ${text}`);
    }
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  buildReferenceId(clientId: string): string {
    const suffix = clientId.slice(-6).toUpperCase();
    return `P360-${suffix}-${Date.now()}`;
  }

  requireClientId(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new BadRequestException('No organisation context');
    return actor.clientId;
  }

  getDefaultOrgCode(): string {
    return this.defaultOrgCode;
  }

  async getOrganisationOwner(clientId: string) {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      include: { owner: true },
    });
    return client?.owner ?? null;
  }

  async saveClientId(actor: AuthenticatedUser, orgCode: string) {
    const clientId = this.requireClientId(actor);
    
    const cleanOrgCode = orgCode?.trim().toUpperCase();
    if (!cleanOrgCode || !/^[A-Z0-9]{6,20}$/.test(cleanOrgCode)) {
      throw new BadRequestException('Invalid Client ID format. It must be alphanumeric and between 6 to 20 characters long.');
    }

    const conn = await this.prisma.verifimeConnection.findUnique({
      where: { clientId },
    });
    if (!conn) {
      throw new BadRequestException('VerifiMe onboarding has not been initialized.');
    }

    const updated = await this.prisma.verifimeConnection.update({
      where: { clientId },
      data: {
        verifimeOrgCode: cleanOrgCode,
        isActive: true,
        connectedAt: new Date(),
      },
    });

    return {
      success: true,
      verifimeOrgCode: updated.verifimeOrgCode,
      isActive: updated.isActive,
      message: 'VerifiMe connection successfully activated!',
    };
  }
}
