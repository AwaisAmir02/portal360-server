import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { resolveXeroScopesString } from '../integrations/xero/xero-scopes';

export interface XeroAuthPkce {
  codeVerifier: string;
  codeChallenge: string;
}

export interface XeroAuthIdentity {
  sub: string;
  email: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
}

const XERO_AUTH = 'https://login.xero.com/identity/connect/authorize';
const XERO_TOKEN = 'https://identity.xero.com/connect/token';

@Injectable()
export class AuthXeroOAuthService {
  private readonly logger = new Logger(AuthXeroOAuthService.name);

  constructor(private readonly config: ConfigService) {}

  generatePkce(): XeroAuthPkce {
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
      scope: resolveXeroScopesString(),
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'login',
    });
    return `${XERO_AUTH}?${params.toString()}`;
  }

  async exchangeCodeForTokens(
    code: string,
    codeVerifier: string,
  ): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    id_token?: string;
  }> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri(),
      client_id: this.clientId(),
      client_secret: this.clientSecret(),
      code_verifier: codeVerifier,
    });
    const res = await fetch(XERO_TOKEN, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      this.logger.warn({
        msg: 'xero_auth_token_exchange_failed',
        status: res.status,
        error: typeof data.error === 'string' ? data.error : 'unknown',
      });
      throw new Error(
        typeof data.error_description === 'string'
          ? data.error_description
          : `Xero sign-in failed (${res.status})`,
      );
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      id_token?: string;
    };
  }

  parseIdToken(idToken: string): XeroAuthIdentity {
    const parts = idToken.split('.');
    if (parts.length < 2) {
      throw new Error('Invalid Xero identity token');
    }
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;
    const email =
      typeof payload.email === 'string'
        ? payload.email.trim().toLowerCase()
        : typeof payload.preferred_username === 'string'
          ? payload.preferred_username.trim().toLowerCase()
          : '';
    const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    if (!email || !sub) {
      throw new Error('Xero did not return email for this account');
    }
    const given =
      typeof payload.given_name === 'string' ? payload.given_name.trim() : '';
    const family =
      typeof payload.family_name === 'string' ? payload.family_name.trim() : '';
    const name =
      typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim()
        : [given, family].filter(Boolean).join(' ').trim() || undefined;
    return {
      sub,
      email,
      firstName: given || undefined,
      lastName: family || undefined,
      fullName: name,
    };
  }

  private clientId(): string {
    const v =
      this.config.get<string>('auth.xeroAuth.clientId')?.trim() ||
      this.config.get<string>('integrations.xero.clientId')?.trim();
    if (!v) throw new Error('XERO_CLIENT_ID is not configured');
    return v;
  }

  private clientSecret(): string {
    const v =
      this.config.get<string>('auth.xeroAuth.clientSecret')?.trim() ||
      this.config.get<string>('integrations.xero.clientSecret')?.trim();
    if (!v) throw new Error('XERO_CLIENT_SECRET is not configured');
    return v;
  }

  private redirectUri(): string {
    const v = this.config.get<string>('auth.xeroAuth.redirectUri')?.trim();
    if (!v) {
      throw new Error(
        'XERO_AUTH_REDIRECT_URI is not configured (e.g. http://localhost:8080/xero/login-callback)',
      );
    }
    return v;
  }
}
