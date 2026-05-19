import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * Handles MYOB webhook/push notifications.
 * MYOB does not have a native webhook system — this service handles any
 * manual or future push triggers. It can be wired to specific business events.
 */
@Injectable()
export class MyobWebhookService {
  private readonly logger = new Logger(MyobWebhookService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Process a generic MYOB notification event.
   * Payload structure TBD per future MYOB webhook integration.
   */
  async processEvent(payload: Record<string, unknown>): Promise<void> {
    this.logger.log({ msg: 'myob_webhook_event_received', payload });
    // Future: dispatch to MYOB sync service based on event type
  }
}
