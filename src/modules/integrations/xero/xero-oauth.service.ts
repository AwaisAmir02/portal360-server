import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const XERO_AUTH = 'https://login.xero.com/identity/connect/authorize';
const XERO_TOKEN = 'https://identity.xero.com/connect/token';
const XERO_CONNECTIONS = 'https://api.xero.com/connections';

const DEFAULT_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'accounting.settings',
  'accounting.transactions',
  'accounting.contacts',
].join(' ');

@Injectable()
export class XeroOAuthService {
  private readonly logger = new Logger(XeroOAuthService.name);

  constructor(private readonly config: ConfigService) {}

  buildAuthorizeUrl(state: string): string {
    const clientId = this.config
      .get<string>('integrations.xero.clientId')
      ?.trim();
    const redirectUri = this.config
      .get<string>('integrations.xero.redirectUri')
      ?.trim();
    if (!clientId || !redirectUri) {
      throw new Error(
        'Xero OAuth is not configured (XERO_CLIENT_ID / XERO_REDIRECT_URI)',
      );
    }
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: process.env.XERO_SCOPES?.trim() || DEFAULT_SCOPES,
      state,
    });
    return `${XERO_AUTH}?${params.toString()}`;
  }

  async exchangeCodeForTokens(code: string): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  }> {
    const clientId = this.config
      .get<string>('integrations.xero.clientId')
      ?.trim();
    const clientSecret = this.config
      .get<string>('integrations.xero.clientSecret')
      ?.trim();
    const redirectUri = this.config
      .get<string>('integrations.xero.redirectUri')
      ?.trim();
    if (!clientId || !clientSecret || !redirectUri) {
      throw new Error('Xero OAuth is not configured');
    }
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    });
    const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const res = await fetch(XERO_TOKEN, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({
        msg: 'xero_token_exchange_failed',
        status: res.status,
        data,
      });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `Xero token exchange failed (${res.status})`,
      );
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
  }

  async fetchFirstTenant(
    accessToken: string,
  ): Promise<{ tenantId: string; tenantName: string }> {
    const res = await fetch(XERO_CONNECTIONS, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    const rows = (await res.json()) as Array<{
      tenantId: string;
      tenantName: string;
    }>;
    if (!res.ok || !Array.isArray(rows) || rows.length === 0) {
      this.logger.warn({ msg: 'xero_connections_failed', status: res.status });
      throw new Error(
        'Could not load Xero organisations. Approve access and retry.',
      );
    }
    const first = rows[0];
    return { tenantId: first.tenantId, tenantName: first.tenantName };
  }

  async refreshAccessToken(refreshToken: string): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  }> {
    const clientId = this.config
      .get<string>('integrations.xero.clientId')
      ?.trim();
    const clientSecret = this.config
      .get<string>('integrations.xero.clientSecret')
      ?.trim();
    if (!clientId || !clientSecret) {
      throw new Error('Xero OAuth is not configured');
    }
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const res = await fetch(XERO_TOKEN, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({
        msg: 'xero_refresh_failed',
        status: res.status,
        data,
      });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `Xero token refresh failed (${res.status})`,
      );
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
  }
}
