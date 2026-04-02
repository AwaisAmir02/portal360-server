import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DEFAULT_SCOPES =
  'offline_access openid profile email Mail.Send Mail.Read User.Read';

@Injectable()
export class OutlookOAuthService {
  private readonly logger = new Logger(OutlookOAuthService.name);

  constructor(private readonly config: ConfigService) {}

  private tenantSegment(): string {
    return (
      this.config.get<string>('integrations.outlook.tenant')?.trim() || 'common'
    );
  }

  private requireConfig() {
    const clientId = this.config.get<string>('integrations.outlook.clientId')?.trim();
    const clientSecret = this.config
      .get<string>('integrations.outlook.clientSecret')
      ?.trim();
    const redirectUri = this.config
      .get<string>('integrations.outlook.redirectUri')
      ?.trim();
    if (!clientId || !clientSecret || !redirectUri) {
      throw new Error(
        'Outlook OAuth is not configured (OUTLOOK_OAUTH_CLIENT_ID / OUTLOOK_OAUTH_CLIENT_SECRET / OUTLOOK_OAUTH_REDIRECT_URI)',
      );
    }
    return { clientId, clientSecret, redirectUri };
  }

  private authBase(): string {
    const t = this.tenantSegment();
    return `https://login.microsoftonline.com/${t}/oauth2/v2.0`;
  }

  buildAuthorizeUrl(state: string): string {
    const { clientId, redirectUri } = this.requireConfig();
    const scope =
      this.config.get<string>('integrations.outlook.scopes')?.trim() ||
      DEFAULT_SCOPES;
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      response_mode: 'query',
      scope,
      state,
    });
    return `${this.authBase()}/authorize?${params.toString()}`;
  }

  async exchangeCodeForTokens(code: string): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  }> {
    const { clientId, clientSecret, redirectUri } = this.requireConfig();
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });
    const res = await fetch(`${this.authBase()}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({ msg: 'outlook_token_exchange_failed', status: res.status, data });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `Outlook token exchange failed (${res.status})`,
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
    const scope =
      this.config.get<string>('integrations.outlook.scopes')?.trim() ||
      DEFAULT_SCOPES;
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope,
    });
    const res = await fetch(`${this.authBase()}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({ msg: 'outlook_refresh_failed', status: res.status, data });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `Outlook refresh failed (${res.status})`,
      );
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
  }

  async fetchGraphPrimaryEmail(accessToken: string): Promise<string> {
    const res = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await res.json()) as { mail?: string; userPrincipalName?: string };
    if (!res.ok) {
      this.logger.warn({ msg: 'outlook_graph_me_failed', status: res.status, data });
      throw new Error('Could not read Microsoft Graph profile.');
    }
    const mail = data.mail?.trim() || data.userPrincipalName?.trim();
    if (!mail) throw new Error('Microsoft account has no mail in profile.');
    return mail;
  }
}
