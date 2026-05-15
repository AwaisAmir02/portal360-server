import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';

const XERO_AUTH_URL = 'https://login.xero.com/identity/connect/authorize';
const XERO_TOKEN_URL = 'https://identity.xero.com/connect/token';
const XERO_REVOKE_URL = 'https://identity.xero.com/connect/revocation';
const XERO_CONNECTIONS_URL = 'https://api.xero.com/connections';

/**
 * XPM requests only practicemanager scopes — no accounting scopes.
 * This keeps the OAuth grant minimal and independent of Xero Accounting.
 */
const XPM_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'practicemanager.job.read',
  'practicemanager.client.read',
  'practicemanager.staff.read',
  'practicemanager.time.read',
].join(' ');

export interface XpmPkce {
  codeVerifier: string;
  codeChallenge: string;
}

export interface XpmTenant {
  tenantId: string;
  tenantName: string;
  tenantType: string;
}

@Injectable()
export class XpmOAuthService {
  private readonly logger = new Logger(XpmOAuthService.name);

  constructor(private readonly config: ConfigService) {}

  generatePkce(): XpmPkce {
    const codeVerifier = randomBytes(64).toString('base64url').slice(0, 128);
    const codeChallenge = createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    return { codeVerifier, codeChallenge };
  }

  buildAuthorizeUrl(state: string, codeChallenge: string): string {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.clientId(),
      redirect_uri: this.redirectUri(),
      scope: XPM_SCOPES,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'login',
    });
    return `${XERO_AUTH_URL}?${params.toString()}`;
  }

  async exchangeCodeForTokens(
    code: string,
    codeVerifier: string,
  ): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  }> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri(),
      client_id: this.clientId(),
      client_secret: this.clientSecret(),
      code_verifier: codeVerifier,
    });
    const res = await fetch(XERO_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({ msg: 'xpm_token_exchange_failed', status: res.status, data });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `XPM token exchange failed (${res.status})`,
      );
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      scope?: string;
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  }> {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: this.clientId(),
      client_secret: this.clientSecret(),
    });
    const res = await fetch(XERO_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({ msg: 'xpm_token_refresh_failed', status: res.status, data });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `XPM token refresh failed (${res.status})`,
      );
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
  }

  async revokeToken(token: string): Promise<void> {
    try {
      const creds = Buffer.from(
        `${this.clientId()}:${this.clientSecret()}`,
      ).toString('base64');
      await fetch(XERO_REVOKE_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${creds}`,
        },
        body: new URLSearchParams({ token }).toString(),
      });
    } catch (e) {
      this.logger.warn({ msg: 'xpm_revoke_failed', error: String(e) });
    }
  }

  async fetchTenants(accessToken: string): Promise<XpmTenant[]> {
    const res = await fetch(XERO_CONNECTIONS_URL, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`XPM tenants fetch failed (${res.status})`);
    }
    const data = (await res.json()) as XpmTenant[];
    return Array.isArray(data) ? data : [];
  }

  redirectUri(): string {
    return (
      this.config.get<string>('integrations.xpm.redirectUri')?.trim() ||
      'http://localhost:8080/xpm-callback'
    );
  }

  private clientId(): string {
    return (
      this.config.get<string>('integrations.xpm.clientId')?.trim() ||
      this.config.get<string>('integrations.xero.clientId')?.trim() ||
      ''
    );
  }

  private clientSecret(): string {
    return (
      this.config.get<string>('integrations.xpm.clientSecret')?.trim() ||
      this.config.get<string>('integrations.xero.clientSecret')?.trim() ||
      ''
    );
  }
}
