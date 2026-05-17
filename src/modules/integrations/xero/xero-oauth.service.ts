import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { XeroClient } from 'xero-node';
import { resolveXeroScopesArray, resolveXeroScopesString } from './xero-scopes';

export interface XeroTenant {
  tenantId: string;
  tenantName: string;
  tenantType: string;
}

export interface XeroPkce {
  codeVerifier: string;
  codeChallenge: string;
}

const XERO_AUTH = 'https://login.xero.com/identity/connect/authorize';
const XERO_TOKEN = 'https://identity.xero.com/connect/token';

@Injectable()
export class XeroOAuthService {
  private readonly logger = new Logger(XeroOAuthService.name);

  constructor(private readonly config: ConfigService) {}

  // ─── PKCE (manual — required for stateless multi-instance deployments) ────────
  // xero-node SDK stores PKCE verifier per-instance; we must generate it externally
  // so it can be serialised to Redis and reused across horizontally-scaled instances.

  generatePkce(): XeroPkce {
    const codeVerifier = randomBytes(64).toString('base64url').slice(0, 128);
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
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

  // ─── Token exchange (manual — SDK apiCallback() cannot accept an external PKCE
  //     verifier on a fresh client instance; raw fetch is the correct approach here) ─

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
      // Log only non-sensitive fields — never log token values or full response body.
      this.logger.warn({
        msg: 'xero_token_exchange_failed',
        status: res.status,
        error: typeof data.error === 'string' ? data.error : 'unknown',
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
      scope?: string;
    };
  }

  // ─── SDK: Fetch tenants via xero-node updateTenants() ────────────────────────

  async fetchAllTenants(accessToken: string): Promise<XeroTenant[]> {
    const xero = await this.buildClient(accessToken);
    await xero.updateTenants();
    const tenants = xero.tenants as Array<{
      tenantId: string;
      tenantName?: string;
      tenantType?: string;
    }>;
    if (!Array.isArray(tenants) || tenants.length === 0) {
      throw new Error(
        'No Xero organisations found. Connect at least one Xero organisation.',
      );
    }
    return tenants.map((t) => ({
      tenantId: t.tenantId,
      tenantName: t.tenantName ?? 'Unknown',
      tenantType: t.tenantType ?? 'ORGANISATION',
    }));
  }

  async fetchFirstTenant(
    accessToken: string,
  ): Promise<{ tenantId: string; tenantName: string }> {
    const tenants = await this.fetchAllTenants(accessToken);
    return tenants[0];
  }

  // ─── SDK: Token refresh via xero-node refreshToken() ─────────────────────────

  async refreshAccessToken(refreshToken: string): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  }> {
    const xero = await this.buildClient(undefined, refreshToken, 0);
    try {
      const tokenSet = await xero.refreshToken();
      return {
        access_token: (tokenSet as any).access_token ?? '',
        refresh_token: (tokenSet as any).refresh_token,
        expires_in: (tokenSet as any).expires_in ?? 1800,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn({ msg: 'xero_refresh_failed', error: msg });
      throw new Error(`Xero token refresh failed: ${msg}`);
    }
  }

  // ─── SDK: Token revocation via xero-node revokeToken() ───────────────────────

  async revokeToken(refreshToken: string): Promise<void> {
    try {
      const xero = await this.buildClient(undefined, refreshToken, 0);
      // xero-node v14 revokeToken() reads from the internal tokenSet; no argument needed
      await xero.revokeToken();
    } catch (err) {
      this.logger.warn({
        msg: 'xero_revoke_failed',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ─── SDK: XeroClient factory ──────────────────────────────────────────────────
  // Public — shared by XeroSyncService and XeroIntegrationService so client
  // construction is never duplicated and the race condition cannot recur.

  async buildClient(
    accessToken?: string,
    refreshToken?: string,
    expiresIn?: number,
  ): Promise<XeroClient> {
    const xero = new XeroClient({
      clientId: this.clientId(),
      clientSecret: this.clientSecret(),
      redirectUris: [this.redirectUri()],
      scopes: resolveXeroScopesArray(),
    });
    // initialize() fetches the OpenID Connect discovery document.
    // openid-client caches it at process level, so subsequent calls are fast.
    await xero.initialize();
    if (accessToken || refreshToken) {
      // setTokenSet is synchronous in xero-node v14
      xero.setTokenSet({
        access_token: accessToken ?? '',
        refresh_token: refreshToken ?? undefined,
        expires_in: expiresIn ?? 1800,
        token_type: 'Bearer',
        scope: resolveXeroScopesString(),
      } as any);
    }
    return xero;
  }

  // ─── Config helpers ───────────────────────────────────────────────────────────

  private clientId(): string {
    const v = this.config.get<string>('integrations.xero.clientId')?.trim();
    if (!v) throw new Error('XERO_CLIENT_ID is not configured');
    return v;
  }

  private clientSecret(): string {
    const v = this.config.get<string>('integrations.xero.clientSecret')?.trim();
    if (!v) throw new Error('XERO_CLIENT_SECRET is not configured');
    return v;
  }

  private redirectUri(): string {
    const v = this.config.get<string>('integrations.xero.redirectUri')?.trim();
    if (!v) throw new Error('XERO_REDIRECT_URI is not configured');
    return v;
  }
}
