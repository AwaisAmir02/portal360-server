import * as crypto from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, VerifimeOrderStatus, VerifimeStripePaymentStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AzureOpenAiService } from '../../common/services/azure-openai.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  VERIFICATION_PRICING,
  VERIFIME_BASE_URL,
} from './constants/verifime-pricing.constants';
import type { ConnectVerifimeDto } from './dto/connect-verifime.dto';
import type { CalculatePriceDto } from './dto/calculate-price.dto';
import type { CreateOrderDto } from './dto/create-order.dto';
import type { SaveSelectionDto } from './dto/save-selection.dto';

@Injectable()
export class VerifimeService {
  private readonly logger = new Logger(VerifimeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly openAi: AzureOpenAiService,
  ) {}

  // ─── Pricing ─────────────────────────────────────────────────────────────

  async getPricing() {
    let rows = await this.prisma.verifimePricing.findMany();

    if (rows.length === 0) {
      const seed = Object.entries(VERIFICATION_PRICING).map(([key, val]) => ({
        type: key,
        label: val.label,
        description: val.description ?? '',
        price: val.price,
        isPOA: val.isPOA,
        category: val.category,
      }));
      await this.prisma.verifimePricing.createMany({ data: seed });
      rows = await this.prisma.verifimePricing.findMany();
    }

    const result: Record<string, unknown> = {};
    for (const row of rows) {
      result[row.type] = {
        label: row.label,
        description: row.description,
        price: row.price,
        isPOA: row.isPOA,
        category: row.category,
      };
    }
    return result;
  }

  // ─── Connection ───────────────────────────────────────────────────────────

  async getConnection(actor: AuthenticatedUser) {
    const clientId = this.requireClientId(actor);
    const conn = await this.prisma.verifimeConnection.findUnique({
      where: { clientId, isActive: true },
    });
    return {
      isConnected: !!conn,
      connection: conn
        ? {
            connectedAt: conn.connectedAt,
            totalOrders: conn.totalOrders,
            totalSpent: conn.totalSpent,
          }
        : null,
    };
  }

  async connectVerifiMe(actor: AuthenticatedUser, dto: ConnectVerifimeDto) {
    const clientId = this.requireClientId(actor);
    const defaultOrgCode = this.config.get<string>('verifime.orgCode') ?? '';

    await this.prisma.verifimeConnection.upsert({
      where: { clientId },
      create: {
        clientId,
        connectedByUserId: actor.userId,
        verifimeWebhookSecret: dto.verifimeWebhookSecret,
        verifimeOrgCode: dto.verifimeOrgCode ?? defaultOrgCode,
        isActive: true,
        connectedAt: new Date(),
      },
      update: {
        connectedByUserId: actor.userId,
        verifimeWebhookSecret: dto.verifimeWebhookSecret,
        verifimeOrgCode: dto.verifimeOrgCode ?? defaultOrgCode,
        isActive: true,
        connectedAt: new Date(),
      },
    });

    return { message: 'VerifiMe connected successfully' };
  }

  // ─── Price calculation ────────────────────────────────────────────────────

  async calculatePrice(dto: CalculatePriceDto) {
    const types = dto.verificationTypes.map((v) => v.type);
    const rows = await this.prisma.verifimePricing.findMany({
      where: { type: { in: types } },
    });
    const pricing = Object.fromEntries(rows.map((r) => [r.type, r]));

    let totalAmount = 0;
    const lineItems: unknown[] = [];
    const poaItems: unknown[] = [];

    for (const item of dto.verificationTypes) {
      const p = pricing[item.type];
      if (!p) {
        throw new BadRequestException(`Unknown verification type: ${item.type}`);
      }
      const qty = item.quantity ?? 1;
      if (p.isPOA) {
        poaItems.push({ type: item.type, label: p.label, price: 'POA', quantity: qty });
      } else {
        const itemTotal = (p.price ?? 0) * qty;
        totalAmount += itemTotal;
        lineItems.push({
          type: item.type,
          label: p.label,
          pricePerUnit: p.price,
          quantity: qty,
          total: itemTotal,
        });
      }
    }

    return {
      lineItems,
      poaItems,
      totalAmount,
      currency: 'AUD',
      note:
        poaItems.length > 0
          ? 'Some items are Price on Application (POA). Contact VerifiMe for pricing.'
          : null,
    };
  }

  // ─── Orders ───────────────────────────────────────────────────────────────

  async createOrder(actor: AuthenticatedUser, dto: CreateOrderDto) {
    const clientId = this.requireClientId(actor);

    const connection = await this.prisma.verifimeConnection.findUnique({
      where: { clientId, isActive: true },
    });
    if (!connection) {
      throw new ForbiddenException(
        'VerifiMe not connected. Please connect VerifiMe first.',
      );
    }

    const types = dto.verificationTypes.map((v) => v.type);
    const rows = await this.prisma.verifimePricing.findMany({
      where: { type: { in: types } },
    });
    const pricing = Object.fromEntries(rows.map((r) => [r.type, r]));

    let totalAmount = 0;
    const verificationItems: Array<{
      type: string;
      label: string;
      price: number;
      quantity: number;
    }> = [];

    for (const item of dto.verificationTypes) {
      const p = pricing[item.type];
      if (!p || p.isPOA) continue;
      const qty = item.quantity ?? 1;
      totalAmount += (p.price ?? 0) * qty;
      verificationItems.push({
        type: item.type,
        label: p.label,
        price: p.price ?? 0,
        quantity: qty,
      });
    }

    if (totalAmount <= 0) {
      throw new BadRequestException('No chargeable verification types selected');
    }

    const referenceId = `P360-${clientId.slice(-6)}-${Date.now()}`;

    // ── Charge via SaaS Admin ──────────────────────────────────────────────
    const saasAdminUrl = this.config.get<string>('saasAdmin.url');
    const saasAdminKey = this.config.get<string>('saasAdmin.apiKey');
    let stripePaymentIntentId: string | undefined;

    if (saasAdminUrl && saasAdminKey) {
      const chargeRes = await fetch(`${saasAdminUrl}/api/tenant/charge-verifime`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': saasAdminKey,
          'Idempotency-Key': `charge_verifime_${referenceId}`,
        },
        body: JSON.stringify({
          email: actor.email,
          tenantId: clientId,
          amount: totalAmount,
          currency: 'aud',
          description: `VerifiMe Verification - ${referenceId}`,
          metadata: {
            portalReference: referenceId,
            crmEntityId: dto.crmEntityId,
            clientId,
            userId: actor.userId,
            verificationTypes: types.join(','),
          },
        }),
      });

      const chargeData = (await chargeRes.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        data?: { paymentIntentId?: string };
      } | null;

      if (!chargeRes.ok || !chargeData?.success) {
        throw new BadRequestException(
          chargeData?.message ?? 'Payment processing failed',
        );
      }
      stripePaymentIntentId = chargeData.data?.paymentIntentId;
    } else {
      this.logger.warn(
        '[VerifiMe] SAAS_ADMIN_URL/SAAS_ADMIN_API_KEY not configured — skipping payment charge',
      );
    }

    // ── Persist order ──────────────────────────────────────────────────────
    const order = await this.prisma.verifimeOrder.create({
      data: {
        clientId,
        crmEntityId: dto.crmEntityId,
        createdByUserId: actor.userId,
        endClientEmail: dto.endClientEmail,
        endClientName: dto.endClientName,
        endClientPhone: dto.endClientPhone,
        verificationItems,
        totalAmount,
        stripePaymentIntentId,
        stripePaymentStatus: VerifimeStripePaymentStatus.SUCCEEDED,
        verifimeReferenceId: referenceId,
        inviteSentAt: new Date(),
      },
    });

    // ── Send VerifiMe invite ───────────────────────────────────────────────
    const inviteResult = await this.sendVerificationInvite({
      orgCode: connection.verifimeOrgCode ?? undefined,
      endClientEmail: dto.endClientEmail,
      referenceId,
    });

    if (inviteResult.success) {
      await this.prisma.verifimeOrder.update({
        where: { id: order.id },
        data: {
          verifimeInviteId: (inviteResult.data as { invitationId?: string; id?: string })?.invitationId
            ?? (inviteResult.data as { id?: string })?.id,
          verifimeStatus: VerifimeOrderStatus.INVITE_SENT,
        },
      });
      await this.prisma.verifimeConnection.update({
        where: { clientId },
        data: {
          totalOrders: { increment: 1 },
          totalSpent: { increment: totalAmount },
        },
      });
    } else {
      await this.prisma.verifimeOrder.update({
        where: { id: order.id },
        data: { verifimeStatus: VerifimeOrderStatus.FAILED },
      });
      this.logger.error(
        `[VerifiMe] Invite failed for order ${order.id} (ref: ${referenceId}). ` +
          `Stripe intent ${stripePaymentIntentId} may need manual refund.`,
      );
    }

    return {
      orderId: order.id,
      referenceId,
      totalCharged: totalAmount,
      currency: 'AUD',
      inviteSent: inviteResult.success,
      stripePaymentIntentId,
    };
  }

  async getClientOrders(actor: AuthenticatedUser, crmEntityId: string) {
    const clientId = this.requireClientId(actor);
    return this.prisma.verifimeOrder.findMany({
      where: { clientId, crmEntityId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOrderStatus(actor: AuthenticatedUser, orderId: string) {
    const clientId = this.requireClientId(actor);
    const order = await this.prisma.verifimeOrder.findFirst({
      where: { id: orderId, clientId },
    });
    if (!order) throw new NotFoundException('Order not found');

    return {
      orderId: order.id,
      referenceId: order.verifimeReferenceId,
      status: order.verifimeStatus,
      stripeStatus: order.stripePaymentStatus,
      totalAmount: order.totalAmount,
      verificationItems: order.verificationItems,
      endClientEmail: order.endClientEmail,
      reportUrl: order.verificationReportUrl,
      resultData: order.verifimeResultData,
      createdAt: order.createdAt,
      completedAt: order.completedAt,
    };
  }

  // ─── Webhook ──────────────────────────────────────────────────────────────

  async handleWebhook(rawBody: Buffer, headers: Record<string, string>, body: Record<string, unknown>) {
    const eventName = (body.eventName ?? body.event) as string | undefined;
    const eventId = body.eventId as string | undefined;
    const referenceData =
      typeof body.metadata === 'string'
        ? body.metadata
        : (body.referenceData as string | undefined);

    if (!referenceData) {
      throw new BadRequestException('Missing referenceData');
    }

    const order = await this.prisma.verifimeOrder.findUnique({
      where: { verifimeReferenceId: referenceData },
    });
    if (!order) {
      return { received: true };
    }

    if (eventName !== 'RISK_ASSESSMENT_UPDATED') {
      return { received: true };
    }

    const connection = await this.prisma.verifimeConnection.findUnique({
      where: { clientId: order.clientId, isActive: true },
    });
    if (!connection?.verifimeWebhookSecret) {
      throw new ForbiddenException('Missing webhook secret');
    }

    // ── Verify HMAC signature ─────────────────────────────────────────────
    const signature = headers['x-verifime-signature'] ?? headers['x-verifime-hmac-sha256'];
    if (!signature) {
      throw new ForbiddenException('Missing signature');
    }

    const expected = crypto
      .createHmac('sha256', connection.verifimeWebhookSecret)
      .update(rawBody)
      .digest('hex');

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (
      sigBuf.length !== expBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expBuf)
    ) {
      throw new ForbiddenException('Invalid signature');
    }

    // ── Idempotency ────────────────────────────────────────────────────────
    let webhookEventId: string | undefined;
    if (eventId) {
      const existing = await this.prisma.verifimeWebhookEvent.findUnique({
        where: { eventId },
      });
      if (existing) return { received: true, duplicate: true };

      const eventDoc = await this.prisma.verifimeWebhookEvent.create({
        data: { eventId, referenceData, status: 'PENDING', payload: body as Prisma.InputJsonValue },
      });
      webhookEventId = eventDoc.id;
    }

    try {
      const assessmentStatus = body.assessmentStatus as string | undefined;

      if (!assessmentStatus || ['PENDING', 'PRELIMINARY'].includes(assessmentStatus)) {
        if (webhookEventId) {
          await this.prisma.verifimeWebhookEvent.update({
            where: { id: webhookEventId },
            data: { status: 'PROCESSED' },
          });
        }
        return { received: true };
      }

      const newStatus =
        assessmentStatus === 'ASSESSED'
          ? VerifimeOrderStatus.COMPLETED
          : (assessmentStatus.toLowerCase() as VerifimeOrderStatus);

      await this.prisma.verifimeOrder.update({
        where: { id: order.id },
        data: {
          verifimeStatus: newStatus,
          assessmentStatus,
          verifimeResultData: body as Prisma.InputJsonValue,
          verificationReportUrl:
            (body.assessmentPortalUrl as string | undefined) ??
            order.verificationReportUrl ??
            undefined,
          ...(newStatus === VerifimeOrderStatus.COMPLETED && {
            completedAt: new Date(),
          }),
        },
      });

      if (webhookEventId) {
        await this.prisma.verifimeWebhookEvent.update({
          where: { id: webhookEventId },
          data: { status: 'PROCESSED' },
        });
      }

      return { received: true };
    } catch (err) {
      if (webhookEventId) {
        await this.prisma.verifimeWebhookEvent.update({
          where: { id: webhookEventId },
          data: {
            status: 'FAILED',
            error: err instanceof Error ? err.message : String(err),
          },
        });
      }
      throw err;
    }
  }

  // ─── AI PDF Analysis ─────────────────────────────────────────────────────

  async analyzePdf(fileBuffer: Buffer, fileName: string) {
    const allPricing = await this.getPricing();

    const pricingKeys = Object.keys(allPricing);
    const pricingSummary = pricingKeys
      .map((k) => {
        const p = allPricing[k] as { label: string; category: string; isPOA: boolean; price: number | null };
        return `- ${k}: ${p.label} (${p.category})${p.isPOA ? ' [POA]' : ` — $${p.price}`}`;
      })
      .join('\n');

    // Extract readable text from PDF buffer (works for text-based PDFs)
    const pdfText = this.extractTextFromPdfBuffer(fileBuffer);

    const prompt = `You are a KYC/AML compliance expert for Australian financial services.

A user has uploaded a document named "${fileName}". Here is any readable text extracted from the document:
---
${pdfText.slice(0, 3000)}
---

Available VerifiMe verification types:
${pricingSummary}

Based on the document name and content, suggest which verification types are most appropriate. Return ONLY a JSON object in this exact format:
{
  "suggestedKeys": ["type_key_1", "type_key_2"],
  "explanation": "Brief explanation of why these verifications are recommended."
}

Only include keys from the list above. Do not add any text outside the JSON.`;

    const aiResponse = await this.openAi.chat({
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.1,
      maxTokens: 500,
    });

    let parsed: { suggestedKeys?: string[]; explanation?: string } = {};
    try {
      const jsonMatch = aiResponse.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsed = JSON.parse(jsonMatch[0]) as typeof parsed;
      }
    } catch {
      this.logger.warn('[VerifiMe] Could not parse AI response as JSON');
    }

    const suggestedKeys = (parsed.suggestedKeys ?? []).filter((k) =>
      pricingKeys.includes(k),
    );

    return {
      allPricing,
      suggestedKeys,
      aiReasoning: parsed.explanation ?? 'No explanation provided.',
      documentName: fileName,
    };
  }

  // ─── Save AI selection ────────────────────────────────────────────────────

  async saveSelection(actor: AuthenticatedUser, dto: SaveSelectionDto) {
    const clientId = this.requireClientId(actor);

    const rows = await this.prisma.verifimePricing.findMany({
      where: { type: { in: dto.selectedVerifications } },
    });
    const pricing = Object.fromEntries(rows.map((r) => [r.type, r]));

    let totalAmount = 0;
    for (const key of dto.selectedVerifications) {
      const p = pricing[key];
      if (p && !p.isPOA && p.price != null) {
        totalAmount += p.price;
      }
    }

    return this.prisma.verifimeSuggestion.create({
      data: {
        clientId,
        crmEntityId: dto.crmEntityId,
        createdByUserId: actor.userId,
        documentName: dto.documentName ?? 'Unknown Document',
        suggestedVerifications: dto.suggestedVerifications ?? [],
        selectedVerifications: dto.selectedVerifications,
        totalAmount,
      },
    });
  }

  // ─── Internal helpers ─────────────────────────────────────────────────────

  private requireClientId(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException('This action requires a tenant context');
    }
    return actor.clientId;
  }

  async sendVerificationInvite(params: {
    orgCode?: string;
    endClientEmail: string;
    referenceId: string;
  }): Promise<{ success: boolean; data?: unknown; error?: string }> {
    const defaultOrgCode =
      this.config.get<string>('verifime.orgCode') ?? '';
    const orgCode = params.orgCode || defaultOrgCode;

    try {
      this.logger.log(
        `[VerifiMe] Sending invite to ${params.endClientEmail} (ref: ${params.referenceId})`,
      );
      const res = await fetch(`${VERIFIME_BASE_URL}/v1/user/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: params.endClientEmail,
          code: orgCode,
          referenceData: params.referenceId,
        }),
      });

      const data = (await res.json().catch(() => null)) as unknown;
      if (!res.ok) {
        const msg = (data as { message?: string })?.message ?? `HTTP ${res.status}`;
        this.logger.error(`[VerifiMe] Invite error: ${msg}`);
        return { success: false, error: msg };
      }

      this.logger.log(`[VerifiMe] Invite sent successfully for ${params.endClientEmail}`);
      return { success: true, data };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`[VerifiMe] Invite exception: ${msg}`);
      return { success: false, error: msg };
    }
  }

  private extractTextFromPdfBuffer(buffer: Buffer): string {
    // Best-effort plain text extraction from PDF binary (works for non-encrypted text PDFs)
    const raw = buffer.toString('latin1');
    const chunks: string[] = [];
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let match: RegExpExecArray | null;
    while ((match = streamRegex.exec(raw)) !== null) {
      const printable = match[1].replace(/[^\x20-\x7E\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim();
      if (printable.length > 20) chunks.push(printable);
    }
    return chunks.join('\n').slice(0, 5000) || '(No readable text found in document)';
  }
}
