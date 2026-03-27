import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type VerifymyStatusResponse = {
  provider: 'VERIFYMY';
  configured: boolean;
  message: string;
};

@Injectable()
export class VerifymyService {
  constructor(private readonly config: ConfigService) {}

  getStatus(): VerifymyStatusResponse {
    const apiKey = this.config
      .get<string>('integrations.verifymy.apiKey')
      ?.trim();
    const clientId = this.config
      .get<string>('integrations.verifymy.clientId')
      ?.trim();
    const enabled = Boolean(apiKey || clientId);
    return {
      provider: 'VERIFYMY',
      configured: enabled,
      message: enabled
        ? 'VerifyMy credentials are present on the server.'
        : 'VerifyMy is not configured (set VERIFYMY_API_KEY and/or VERIFYMY_CLIENT_ID).',
    };
  }
}
