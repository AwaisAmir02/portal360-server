import * as crypto from 'crypto';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../../common/decorators/public.decorator';
import { PrismaService } from '../../../prisma/prisma.service';
import { VerifimeOrderStatus, VerifimeWebhookStatus } from '@prisma/client';
import { VerifimeScheduleService } from '../services/verifime-schedule.service';

@ApiTags('VerifiMe — Webhook')
@Controller('verifime/webhook')
export class VerifimeWebhookController {
  private readonly logger = new Logger(VerifimeWebhookController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduleService: VerifimeScheduleService,
  ) {}

  @Post()
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'VerifiMe webhook receiver (no auth)' })
  async handleWebhook(@Req() req: Request, @Body() body: Record<string, unknown>) {
    // ── 1. HMAC signature verification (before any DB work) ──────────────
    const secret = process.env.VERIFIME_WEBHOOK_SECRET;
    if (secret) {
      const signature = req.headers['x-verifime-signature'] as string | undefined;
      if (!signature) throw new UnauthorizedException('Missing webhook signature');

      const bodyString = JSON.stringify(body);
      const expected = crypto.createHmac('sha256', secret).update(bodyString).digest('hex');
      const sigBuf = Buffer.from(signature);
      const expBuf = Buffer.from(expected);
      const match =
        sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);

      if (!match) throw new UnauthorizedException('Invalid webhook signature');
    } else {
      this.logger.warn('VERIFIME_WEBHOOK_SECRET not set — skipping signature verification');
    }

    // ── 2. Only handle RISK_ASSESSMENT_UPDATED ────────────────────────────
    const eventType = (body.event ?? body.type ?? body.eventType) as string | undefined;
    if (eventType && eventType !== 'RISK_ASSESSMENT_UPDATED') {
      return { received: true, processed: false, reason: 'unhandled_event_type' };
    }

    // ── 3. Idempotency check ──────────────────────────────────────────────
    const eventId = ((body.eventId ?? body.id) as string | undefined) ?? `auto-${Date.now()}`;
    const referenceId = (body.referenceId ?? body.reference ?? body.portalReference) as string | undefined;

    if (!referenceId) {
      this.logger.warn('Webhook missing referenceId — cannot process');
      return { received: true, processed: false, reason: 'missing_reference_id' };
    }

    const existingEvent = await this.prisma.verifimeWebhookEvent.findUnique({ where: { eventId } });
    if (existingEvent?.status === VerifimeWebhookStatus.PROCESSED) {
      return { received: true, processed: false, reason: 'already_processed' };
    }

    // ── 4. Find order ─────────────────────────────────────────────────────
    const order = await this.prisma.verifimeOrder.findFirst({
      where: { verifimeReferenceId: referenceId },
    });
    if (!order) {
      this.logger.warn(`Webhook received for unknown reference: ${referenceId}`);
      return { received: true, processed: false, reason: 'order_not_found' };
    }

    // ── 5. Record event as pending ────────────────────────────────────────
    const webhookEvent = await this.prisma.verifimeWebhookEvent.upsert({
      where: { eventId },
      create: {
        eventId,
        referenceData: referenceId,
        status: VerifimeWebhookStatus.PENDING,
        payload: body as object,
      },
      update: { payload: body as object, status: VerifimeWebhookStatus.PENDING },
    });

    // ── 6. Skip interim statuses ──────────────────────────────────────────
    const assessmentStatus = (
      body.assessmentStatus ??
      body.status ??
      (body.assessment as any)?.status
    ) as string | undefined;

    if (assessmentStatus && ['PENDING', 'PRELIMINARY', 'IN_PROGRESS'].includes(assessmentStatus.toUpperCase())) {
      await this.prisma.verifimeWebhookEvent.update({
        where: { id: webhookEvent.id },
        data: { status: VerifimeWebhookStatus.PROCESSED },
      });
      return { received: true, processed: false, reason: 'interim_status' };
    }

    // ── 7. Process completion ─────────────────────────────────────────────
    try {
      const riskRating = (body.riskRating ?? body.risk ?? (body.assessment as any)?.riskRating) as string | undefined;
      const customerName = (body.customerName ?? body.fullName ?? body.name) as string | undefined;
      const reportUrl = (body.reportUrl ?? body.verificationReportUrl ?? (body.assessment as any)?.reportUrl) as string | undefined;

      await this.scheduleService.processWebhookResult({
        orderId: order.id,
        assessmentStatus: assessmentStatus ?? 'ASSESSED',
        riskRating,
        customerName,
        reportUrl,
        rawPayload: body,
      });

      await this.prisma.verifimeWebhookEvent.update({
        where: { id: webhookEvent.id },
        data: { status: VerifimeWebhookStatus.PROCESSED },
      });

      return { received: true, processed: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Webhook processing error for order ${order.id}: ${message}`);
      await this.prisma.verifimeWebhookEvent.update({
        where: { id: webhookEvent.id },
        data: { status: VerifimeWebhookStatus.FAILED, error: message },
      });
      return { received: true, processed: false, reason: 'processing_error', error: message };
    }
  }
}
