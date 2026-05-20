import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const MYOB_AUTH = 'https://secure.myob.com/oauth2/account/authorize';
const MYOB_TOKEN = 'https://secure.myob.com/oauth2/v1/authorize';
const MYOB_API_ROOT = 'https://api.myob.com/accountright';

export type MyobCompanyFile = {
  Id: string;
  Name: string;
  Uri: string;
};

@Injectable()
export class MyobOAuthService {
  private readonly logger = new Logger(MyobOAuthService.name);

  constructor(private readonly config: ConfigService) {}

  private clientConfig() {
    const clientId = this.config
      .get<string>('integrations.myob.clientId')
      ?.trim();
    const clientSecret = this.config
      .get<string>('integrations.myob.clientSecret')
      ?.trim();
    const redirectUri = this.config
      .get<string>('integrations.myob.redirectUri')
      ?.trim();
    if (!clientId || !clientSecret || !redirectUri) {
      throw new Error(
        'MYOB OAuth is not configured (MYOB_CLIENT_ID / MYOB_CLIENT_SECRET / MYOB_REDIRECT_URI)',
      );
    }
    return { clientId, clientSecret, redirectUri };
  }

  buildAuthorizeUrl(state: string): string {
    const { clientId, redirectUri } = this.clientConfig();
    const scopes =
      process.env.MYOB_SCOPES?.trim() ||
      'sme-general-ledger sme-sales sme-contacts-customer offline_access CompanyFile';
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: scopes,
      state,
      prompt: 'login consent',
    });
    return `${MYOB_AUTH}?${params.toString().replace(/\+/g, '%20')}`;
  }

  async exchangeCodeForTokens(code: string): Promise<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  }> {
    const { clientId, clientSecret, redirectUri } = this.clientConfig();
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    });
    const res = await fetch(MYOB_TOKEN, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    
    const text = await res.text();
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text);
    } catch {
      this.logger.warn({
        msg: 'myob_token_exchange_non_json',
        status: res.status,
        text: text.slice(0, 500),
      });
      throw new Error(`MYOB token exchange returned invalid response (${res.status}): ${text.slice(0, 200)}`);
    }

    if (!res.ok) {
      this.logger.warn({
        msg: 'myob_token_exchange_failed',
        status: res.status,
        data,
      });
      throw new Error(
        typeof data.error_description === 'string'
          ? String(data.error_description)
          : `MYOB token exchange failed (${res.status})`,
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
    const { clientId, clientSecret } = this.clientConfig();
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const res = await fetch(MYOB_TOKEN, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });
    
    const text = await res.text();
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text);
    } catch {
      this.logger.warn({
        msg: 'myob_refresh_non_json',
        status: res.status,
        text: text.slice(0, 500),
      });
      throw new Error(`MYOB token refresh returned invalid response (${res.status}): ${text.slice(0, 200)}`);
    }

    if (!res.ok) {
      this.logger.warn({
        msg: 'myob_refresh_failed',
        status: res.status,
        data,
      });
      throw new Error(`MYOB token refresh failed (${res.status})`);
    }
    return data as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
  }

  apiHeaders(accessToken: string): Record<string, string> {
    const { clientId } = this.clientConfig();
    return {
      Authorization: `Bearer ${accessToken}`,
      'x-myobapi-key': clientId,
      'x-myobapi-version': 'v2',
      Accept: 'application/json',
    };
  }

  async fetchCompanyFiles(accessToken: string): Promise<MyobCompanyFile[]> {
    const { clientId } = this.clientConfig();
    const res = await fetch(`${MYOB_API_ROOT}/`, {
      headers: this.apiHeaders(accessToken),
    });
    
    if (!res.ok) {
      const text = await res.text();
      this.logger.warn({
        msg: 'myob_company_files_failed',
        status: res.status,
        text: text.slice(0, 500),
      });
      return [];
    }

    try {
      const raw = (await res.json()) as
        | { Items?: MyobCompanyFile[] }
        | MyobCompanyFile[];
      let files: MyobCompanyFile[] = [];
      if (Array.isArray(raw)) files = raw;
      else if (raw && Array.isArray(raw.Items)) files = raw.Items;
      return files;
    } catch (err) {
      this.logger.warn({
        msg: 'myob_company_files_parse_failed',
        error: err instanceof Error ? err.message : String(err),
      });
      return [];
    }
  }
}
