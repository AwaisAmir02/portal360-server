import {
  Controller,
  Post,
  Req,
  Res,
  Headers,
  HttpCode,
  Logger,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { Public } from '../../../common/decorators/public.decorator';
import { XeroWebhookService, XeroWebhookEvent } from './xero-webhook.service';
import { XeroLoggerService } from './xero-logger.service';

@ApiTags('Integrations — Xero')
@Controller('integrations/xero')
export class XeroWebhookController {
  private readonly logger = new Logger(XeroWebhookController.name);

  constructor(
    private readonly webhookService: XeroWebhookService,
    private readonly xeroLogger: XeroLoggerService,
  ) {}

  @Public()
  @Post('webhook')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async handleWebhook(
    @Req() req: Request,
    @Res() res: Response,
    @Headers('x-xero-signature') signature: string,
  ): Promise<void> {
    const webhookKey = process.env.XERO_WEBHOOK_KEY?.trim();
    const rawBody = (req as any).rawBody as Buffer | undefined;

    // Signature verification
    if (!signature || !webhookKey || !rawBody) {
      this.logger.warn({ msg: 'xero_webhook_missing_signature_or_key' });
      const firstEvent = (req.body as any)?.events?.[0];
      await this.xeroLogger.logEvent({
        tenantId: firstEvent?.tenantId,
        event: 'WEBHOOK_SIGNATURE_FAIL',
        status: 'failed',
        meta: { triggeredBy: 'webhook', note: 'Missing signature or XERO_WEBHOOK_KEY' },
      });
      res.status(401).send();
      return;
    }

    const computed = createHmac('sha256', webhookKey).update(rawBody).digest('base64');
    let valid = false;
    try {
      valid = timingSafeEqual(Buffer.from(computed), Buffer.from(signature));
    } catch {
      valid = false;
    }

    if (!valid) {
      this.logger.warn({ msg: 'xero_webhook_signature_mismatch' });
      const firstEvent = (req.body as any)?.events?.[0];
      await this.xeroLogger.logEvent({
        tenantId: firstEvent?.tenantId,
        event: 'WEBHOOK_SIGNATURE_FAIL',
        status: 'failed',
        meta: { triggeredBy: 'webhook', note: 'HMAC signature mismatch' },
      });
      res.status(401).send();
      return;
    }

    // Respond 200 immediately — Xero requires a response within 5 seconds
    res.status(200).send();

    const events: XeroWebhookEvent[] = (req.body as any)?.events ?? [];

    if (events.length === 0) {
      this.logger.debug({ msg: 'xero_webhook_intent_to_receive_challenge' });
      await this.xeroLogger.logEvent({
        event: 'WEBHOOK_RECEIVED',
        status: 'success',
        meta: { triggeredBy: 'webhook', note: 'Intent to receive challenge' },
      });
      return;
    }

    const firstEvent = events[0];
    await this.xeroLogger.logEvent({
      tenantId: firstEvent?.tenantId,
      event: 'WEBHOOK_RECEIVED',
      status: 'info',
      meta: {
        triggeredBy: 'webhook',
        webhookCategory: firstEvent?.eventCategory,
        webhookType: firstEvent?.eventType,
        note: `${events.length} events received`,
      },
    });

    // Process asynchronously so we don't block the response
    setImmediate(async () => {
      try {
        await this.webhookService.processEvents(events);
        await this.xeroLogger.logEvent({
          tenantId: firstEvent?.tenantId,
          event: 'WEBHOOK_PROCESSED',
          status: 'success',
          meta: {
            triggeredBy: 'webhook',
            webhookCategory: firstEvent?.eventCategory,
            webhookType: firstEvent?.eventType,
            note: `${events.length} events processed`,
          },
        });
      } catch (err) {
        this.logger.error({ msg: 'xero_webhook_process_failed', error: err instanceof Error ? err.message : String(err) });
        await this.xeroLogger.logEvent({
          tenantId: firstEvent?.tenantId,
          event: 'WEBHOOK_FAILED',
          status: 'failed',
          error: err,
          meta: { triggeredBy: 'webhook' },
        });
      }
    });
  }
}
