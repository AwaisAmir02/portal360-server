import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { IntegrationConnection } from '@prisma/client';
import {
  decryptIntegrationSecret,
  encryptIntegrationSecret,
} from '../../common/crypto/integration-token.crypto';
import { IntegrationsRepository } from './integrations.repository';
import { IntegrationNotificationService } from './integration-notification.service';
import { GmailOAuthService } from './email/gmail-oauth.service';
import { OutlookOAuthService } from './email/outlook-oauth.service';
import { MyobOAuthService } from './myob/myob-oauth.service';
import { QuickbooksOAuthService } from './quickbooks/quickbooks-oauth.service';
import { XeroOAuthService } from './xero/xero-oauth.service';
import { XpmOAuthService } from './xpm/xpm-oauth.service';

const SKEW_MS = 10 * 60 * 1000;

/** Error codes from OAuth providers that mean the refresh token is permanently invalid. */
const PERMANENT_ERROR_CODES = [
  'invalid_grant',
  'refresh_token_expired',
  'token_revoked',
  'client_not_found',
  'unauthorized_client',
  'access_denied',
];

function isPermanentOAuthError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return PERMANENT_ERROR_CODES.some((code) => msg.includes(code));
}

async function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class IntegrationTokenService {
  private readonly logger = new Logger(IntegrationTokenService.name);

  constructor(
    private readonly integrations: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly myobOAuth: MyobOAuthService,
    private readonly quickbooksOAuth: QuickbooksOAuthService,
    private readonly gmailOAuth: GmailOAuthService,
    private readonly outlookOAuth: OutlookOAuthService,
    private readonly xpmOAuth: XpmOAuthService,
    private readonly notifications: IntegrationNotificationService,
  ) {}

  private encryptionKey(): string {
    const key = this.config.get<string>('integrations.encryptionKey')?.trim();
    if (!key) throw new Error('INTEGRATION_ENCRYPTION_KEY is not set');
    return key;
  }

  async ensureXeroAccessToken(conn: IntegrationConnection): Promise<string> {
    const key = this.encryptionKey();
    let access = decryptIntegrationSecret(conn.accessTokenEnc, key);
    const expires = conn.tokenExpiresAt ? conn.tokenExpiresAt.getTime() : 0;
    if (expires > Date.now() + SKEW_MS) {
      return access;
    }
    if (!conn.refreshTokenEnc) {
      throw new Error('Xero refresh token missing; reconnect Xero.');
    }
    const refreshPlain = decryptIntegrationSecret(conn.refreshTokenEnc, key);
    let t: Awaited<ReturnType<XeroOAuthService['refreshAccessToken']>>;
    try {
      t = await this.xeroOAuth.refreshAccessToken(refreshPlain);
    } catch (firstErr) {
      if (isPermanentOAuthError(firstErr)) {
        const message = firstErr instanceof Error ? firstErr.message : String(firstErr);
        await this.integrations.updateConnectionStatus(conn.id, 'needs_reauth').catch(() => undefined);
        await this.notifications.notifyReauthRequired(
          conn.clientId,
          'Xero',
          'Your Xero connection needs to be reconnected.',
        );
        throw new Error(`xero_reconnect_required:${message}`);
      }
      this.logger.warn({ msg: 'xero_token_refresh_transient_error_retrying', connectionId: conn.id, err: (firstErr as Error).message });
      await sleepMs(2000);
      try {
        t = await this.xeroOAuth.refreshAccessToken(refreshPlain);
      } catch (retryErr) {
        const message = retryErr instanceof Error ? retryErr.message : String(retryErr);
        this.logger.warn({ msg: 'xero_token_refresh_retry_failed', connectionId: conn.id, err: message });
        throw new Error(`xero_token_refresh_failed:${message}`);
      }
    }
    access = t.access_token;
    const refreshEnc = t.refresh_token
      ? encryptIntegrationSecret(t.refresh_token, key)
      : conn.refreshTokenEnc;
    const accessEnc = encryptIntegrationSecret(access, key);
    const expiresAt = new Date(Date.now() + (t.expires_in ?? 1800) * 1000);
    await this.integrations.updateConnectionTokens(conn.id, {
      accessTokenEnc: accessEnc,
      refreshTokenEnc: refreshEnc,
      tokenExpiresAt: expiresAt,
    });
    this.logger.log({ msg: 'xero_token_refreshed', connectionId: conn.id });
    return access;
  }

  async ensureMyobAccessToken(conn: IntegrationConnection): Promise<string> {
    const key = this.encryptionKey();
    let access = decryptIntegrationSecret(conn.accessTokenEnc, key);
    const expires = conn.tokenExpiresAt ? conn.tokenExpiresAt.getTime() : 0;
    if (expires > Date.now() + SKEW_MS) {
      return access;
    }
    if (!conn.refreshTokenEnc) {
      throw new Error('MYOB refresh token missing; reconnect MYOB.');
    }
    const refreshPlain = decryptIntegrationSecret(conn.refreshTokenEnc, key);
    const t = await this.myobOAuth.refreshAccessToken(refreshPlain);
    access = t.access_token;
    const refreshEnc = t.refresh_token
      ? encryptIntegrationSecret(t.refresh_token, key)
      : conn.refreshTokenEnc;
    const accessEnc = encryptIntegrationSecret(access, key);
    const expiresAt = new Date(Date.now() + (t.expires_in ?? 3600) * 1000);
    await this.integrations.updateConnectionTokens(conn.id, {
      accessTokenEnc: accessEnc,
      refreshTokenEnc: refreshEnc,
      tokenExpiresAt: expiresAt,
    });
    this.logger.log({ msg: 'myob_token_refreshed', connectionId: conn.id });
    return access;
  }

  async ensureQuickbooksAccessToken(
    conn: IntegrationConnection,
  ): Promise<string> {
    const key = this.encryptionKey();
    let access = decryptIntegrationSecret(conn.accessTokenEnc, key);
    const expires = conn.tokenExpiresAt ? conn.tokenExpiresAt.getTime() : 0;
    if (expires > Date.now() + SKEW_MS) {
      return access;
    }
    if (!conn.refreshTokenEnc) {
      throw new Error(
        'QuickBooks refresh token missing; reconnect QuickBooks.',
      );
    }
    const refreshPlain = decryptIntegrationSecret(conn.refreshTokenEnc, key);
    const t = await this.quickbooksOAuth.refreshAccessToken(refreshPlain);
    access = t.access_token;
    const refreshEnc = t.refresh_token
      ? encryptIntegrationSecret(t.refresh_token, key)
      : conn.refreshTokenEnc;
    const accessEnc = encryptIntegrationSecret(access, key);
    const expiresAt = new Date(Date.now() + (t.expires_in ?? 3600) * 1000);
    await this.integrations.updateConnectionTokens(conn.id, {
      accessTokenEnc: accessEnc,
      refreshTokenEnc: refreshEnc,
      tokenExpiresAt: expiresAt,
    });
    this.logger.log({
      msg: 'quickbooks_token_refreshed',
      connectionId: conn.id,
    });
    return access;
  }

  async ensureGmailAccessToken(conn: IntegrationConnection): Promise<string> {
    const key = this.encryptionKey();
    let access = decryptIntegrationSecret(conn.accessTokenEnc, key);
    const expires = conn.tokenExpiresAt ? conn.tokenExpiresAt.getTime() : 0;
    if (expires > Date.now() + SKEW_MS) {
      return access;
    }
    if (!conn.refreshTokenEnc) {
      throw new Error('Gmail refresh token missing; reconnect Gmail.');
    }
    const refreshPlain = decryptIntegrationSecret(conn.refreshTokenEnc, key);
    const t = await this.gmailOAuth.refreshAccessToken(refreshPlain);
    access = t.access_token;
    const refreshEnc = t.refresh_token
      ? encryptIntegrationSecret(t.refresh_token, key)
      : conn.refreshTokenEnc;
    const accessEnc = encryptIntegrationSecret(access, key);
    const expiresAt = new Date(Date.now() + (t.expires_in ?? 3600) * 1000);
    await this.integrations.updateConnectionTokens(conn.id, {
      accessTokenEnc: accessEnc,
      refreshTokenEnc: refreshEnc,
      tokenExpiresAt: expiresAt,
    });
    this.logger.log({ msg: 'gmail_token_refreshed', connectionId: conn.id });
    return access;
  }

  async ensureOutlookAccessToken(conn: IntegrationConnection): Promise<string> {
    const key = this.encryptionKey();
    let access = decryptIntegrationSecret(conn.accessTokenEnc, key);
    const expires = conn.tokenExpiresAt ? conn.tokenExpiresAt.getTime() : 0;
    if (expires > Date.now() + SKEW_MS) {
      return access;
    }
    if (!conn.refreshTokenEnc) {
      throw new Error('Outlook refresh token missing; reconnect Outlook.');
    }
    const refreshPlain = decryptIntegrationSecret(conn.refreshTokenEnc, key);
    const t = await this.outlookOAuth.refreshAccessToken(refreshPlain);
    access = t.access_token;
    const refreshEnc = t.refresh_token
      ? encryptIntegrationSecret(t.refresh_token, key)
      : conn.refreshTokenEnc;
    const accessEnc = encryptIntegrationSecret(access, key);
    const expiresAt = new Date(Date.now() + (t.expires_in ?? 3600) * 1000);
    await this.integrations.updateConnectionTokens(conn.id, {
      accessTokenEnc: accessEnc,
      refreshTokenEnc: refreshEnc,
      tokenExpiresAt: expiresAt,
    });
    this.logger.log({ msg: 'outlook_token_refreshed', connectionId: conn.id });
    return access;
  }

  async ensureXpmAccessToken(conn: IntegrationConnection): Promise<string> {
    const key = this.encryptionKey();
    let access = decryptIntegrationSecret(conn.accessTokenEnc, key);
    const expires = conn.tokenExpiresAt ? conn.tokenExpiresAt.getTime() : 0;
    if (expires > Date.now() + SKEW_MS) {
      return access;
    }
    if (!conn.refreshTokenEnc) {
      throw new Error('XPM refresh token missing; reconnect XPM.');
    }
    const refreshPlain = decryptIntegrationSecret(conn.refreshTokenEnc, key);
    let t: Awaited<ReturnType<XpmOAuthService['refreshAccessToken']>>;
    try {
      t = await this.xpmOAuth.refreshAccessToken(refreshPlain);
    } catch (firstErr) {
      if (isPermanentOAuthError(firstErr)) {
        const message = firstErr instanceof Error ? firstErr.message : String(firstErr);
        await this.integrations.updateConnectionStatus(conn.id, 'needs_reauth').catch(() => undefined);
        await this.notifications.notifyReauthRequired(
          conn.clientId,
          'XPM',
          'Your XPM connection needs to be reconnected.',
        );
        throw new Error(`xpm_reconnect_required:${message}`);
      }
      this.logger.warn({ msg: 'xpm_token_refresh_transient_error_retrying', connectionId: conn.id, err: (firstErr as Error).message });
      await sleepMs(2000);
      try {
        t = await this.xpmOAuth.refreshAccessToken(refreshPlain);
      } catch (retryErr) {
        const message = retryErr instanceof Error ? retryErr.message : String(retryErr);
        this.logger.warn({ msg: 'xpm_token_refresh_retry_failed', connectionId: conn.id, err: message });
        throw new Error(`xpm_token_refresh_failed:${message}`);
      }
    }
    access = t.access_token;
    const refreshEnc = t.refresh_token
      ? encryptIntegrationSecret(t.refresh_token, key)
      : conn.refreshTokenEnc;
    const accessEnc = encryptIntegrationSecret(access, key);
    const expiresAt = new Date(Date.now() + (t.expires_in ?? 1800) * 1000);
    await this.integrations.updateConnectionTokens(conn.id, {
      accessTokenEnc: accessEnc,
      refreshTokenEnc: refreshEnc,
      tokenExpiresAt: expiresAt,
    });
    this.logger.log({ msg: 'xpm_token_refreshed', connectionId: conn.id });
    return access;
  }
}
