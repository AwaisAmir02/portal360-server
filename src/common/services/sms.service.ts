import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import twilio from 'twilio';

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);
  private readonly client: ReturnType<typeof twilio> | null = null;
  private readonly from: string;
  private readonly isConfigured: boolean;

  constructor(private readonly config: ConfigService) {
    const accountSid = this.config.get<string>('twilio.accountSid') ?? '';
    const authToken = this.config.get<string>('twilio.authToken') ?? '';
    this.from = this.config.get<string>('twilio.fromNumber') ?? '';

    this.isConfigured =
      accountSid.length > 0 && authToken.length > 0 && this.from.length > 0;

    if (this.isConfigured) {
      this.client = twilio(accountSid, authToken);
    } else {
      this.logger.warn(
        'Twilio not configured (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM_NUMBER missing). SMS sending disabled.',
      );
    }
  }

  async sendSms(to: string, body: string): Promise<void> {
    if (!this.isConfigured || !this.client) {
      this.logger.log({ msg: 'sms_skipped_not_configured', to });
      return;
    }
    try {
      await this.client.messages.create({ to, from: this.from, body });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`Twilio SMS send failed to ${to}: ${msg}`);
      throw error;
    }
  }
}
