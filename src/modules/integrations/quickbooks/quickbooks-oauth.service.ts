import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const QBO_AUTH = 'https://appcenter.intuit.com/connect/oauth2';
const QBO_TOKEN = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';

@Injectable()
export class QuickbooksOAuthService {
  private readonly logger = new Logger(QuickbooksOAuthService.name);

  constructor(private readonly config: ConfigService) {}

  private clientConfig() {
    const clientId = this.config
      .get<string>('integrations.quickbooks.clientId')
      ?.trim();
    const clientSecret = this.config
      .get<string>('integrations.quickbooks.clientSecret')
      ?.trim();
    const redirectUri = this.config
      .get<string>('integrations.quickbooks.redirectUri')
      ?.trim();
    if (!clientId || !clientSecret || !redirectUri) {
      throw new Error(
        'QuickBooks OAuth is not configured (QUICKBOOKS_CLIENT_ID / QUICKBOOKS_CLIENT_SECRET / QUICKBOOKS_REDIRECT_URI)',
      );
    }
    return { clientId, clientSecret, redirectUri };
  }

  buildAuthorizeUrl(state: string): string {
    const { clientId, redirectUri } = this.clientConfig();
    const scopes =
      this.config.get<string>('integrations.quickbooks.scopes')?.trim() ||
      'com.intuit.quickbooks.accounting openid profile email offline_access';
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      scope: scopes,
      redirect_uri: redirectUri,
      state,
    });
    return `${QBO_AUTH}?${params.toString()}`;
  }

  async exchangeCodeForTokens(code: string): Promise<{
    access_token: string;
    refresh_token: string;
    expires_in: number;
    x_refresh_token_expires_in?: number;
  }> {
    const { clientId, clientSecret, redirectUri } = this.clientConfig();
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    });
    const res = await fetch(QBO_TOKEN, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({
        msg: 'quickbooks_token_exchange_failed',
        status: res.status,
        data,
      });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `QuickBooks token exchange failed (${res.status})`,
      );
    }
    return data as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
      x_refresh_token_expires_in?: number;
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  }> {
    const { clientId, clientSecret } = this.clientConfig();
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const res = await fetch(QBO_TOKEN, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({
        msg: 'quickbooks_refresh_failed',
        status: res.status,
        data,
      });
      throw new Error(`QuickBooks token refresh failed (${res.status})`);
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
  }
}
