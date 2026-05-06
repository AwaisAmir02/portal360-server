import {
  Controller,
  HttpCode,
  Logger,
  Post,
  Req,
  Res,
  Headers,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { Public } from '../../../common/decorators/public.decorator';
import {
  QuickbooksWebhookService,
  QbWebhookNotification,
} from './quickbooks-webhook.service';

@ApiTags('Integrations — QuickBooks')
@Controller('integrations/quickbooks')
export class QuickbooksWebhookController {
  private readonly logger = new Logger(QuickbooksWebhookController.name);

  constructor(private readonly webhookService: QuickbooksWebhookService) {}

  /**
   * Intuit webhook endpoint.
   * - HMAC-SHA256 signature verified against QUICKBOOKS_WEBHOOK_VERIFIER env var.
   * - Responds 200 immediately (Intuit requires a response within 3 seconds).
   * - Event processing happens asynchronously via setImmediate.
   */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async handleWebhook(
    @Req() req: Request,
    @Res() res: Response,
    @Headers('intuit-signature') signature: string,
  ): Promise<void> {
    const verifierKey = process.env.QUICKBOOKS_WEBHOOK_VERIFIER?.trim();
    const rawBody = (req as any).rawBody as Buffer | undefined;

    // Signature verification (skip if verifier not configured — development mode)
    if (verifierKey) {
      if (!signature || !rawBody) {
        this.logger.warn({ msg: 'qb_webhook_missing_signature_or_body' });
        res.status(401).send();
        return;
      }
      const computed = createHmac('sha256', verifierKey).update(rawBody).digest('base64');
      let valid = false;
      try {
        valid = timingSafeEqual(Buffer.from(computed), Buffer.from(signature));
      } catch {
        valid = false;
      }
      if (!valid) {
        this.logger.warn({ msg: 'qb_webhook_signature_mismatch' });
        res.status(401).send();
        return;
      }
    }

    // Respond 200 immediately — Intuit requires a response within 3 seconds
    res.status(200).send();

    const notifications: QbWebhookNotification[] =
      (req.body as any)?.eventNotifications ?? [];

    if (notifications.length === 0) {
      this.logger.debug({ msg: 'qb_webhook_empty_payload' });
      return;
    }

    setImmediate(async () => {
      try {
        await this.webhookService.processNotifications(notifications);
      } catch (err) {
        this.logger.error({
          msg: 'qb_webhook_process_failed',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }
}
