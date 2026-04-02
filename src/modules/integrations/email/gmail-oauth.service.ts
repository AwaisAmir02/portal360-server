import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const DEFAULT_SCOPES =
  'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/userinfo.email';

@Injectable()
export class GmailOAuthService {
  private readonly logger = new Logger(GmailOAuthService.name);

  constructor(private readonly config: ConfigService) {}

  private requireConfig() {
    const clientId = this.config.get<string>('integrations.gmail.clientId')?.trim();
    const clientSecret = this.config
      .get<string>('integrations.gmail.clientSecret')
      ?.trim();
    const redirectUri = this.config.get<string>('integrations.gmail.redirectUri')?.trim();
    if (!clientId || !clientSecret || !redirectUri) {
      throw new Error(
        'Gmail OAuth is not configured (GMAIL_OAUTH_CLIENT_ID / GMAIL_OAUTH_CLIENT_SECRET / GMAIL_OAUTH_REDIRECT_URI)',
      );
    }
    return { clientId, clientSecret, redirectUri };
  }

  buildAuthorizeUrl(state: string): string {
    const { clientId, redirectUri } = this.requireConfig();
    const scope =
      this.config.get<string>('integrations.gmail.scopes')?.trim() || DEFAULT_SCOPES;
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope,
      state,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
    });
    return `${AUTH}?${params.toString()}`;
  }

  async exchangeCodeForTokens(code: string): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  }> {
    const { clientId, clientSecret, redirectUri } = this.requireConfig();
    const body = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });
    const res = await fetch(TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({ msg: 'gmail_token_exchange_failed', status: res.status, data });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `Gmail token exchange failed (${res.status})`,
      );
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  }> {
    const { clientId, clientSecret } = this.requireConfig();
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await fetch(TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({ msg: 'gmail_refresh_failed', status: res.status, data });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `Gmail refresh failed (${res.status})`,
      );
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
  }

  async fetchProfileEmail(accessToken: string): Promise<string> {
    const res = await fetch(
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    const data = (await res.json()) as { emailAddress?: string };
    if (!res.ok || !data.emailAddress) {
      this.logger.warn({ msg: 'gmail_profile_failed', status: res.status, data });
      throw new Error('Could not read Gmail mailbox profile.');
    }
    return data.emailAddress;
  }
}
