import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  decryptIntegrationSecret,
  encryptIntegrationSecret,
} from '../../../common/crypto/integration-token.crypto';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { IntegrationOAuthStateService } from '../integration-oauth-state.service';
import { XpmOAuthService } from './xpm-oauth.service';
import { XpmRepository } from './xpm.repository';
import { XpmSyncService } from './xpm-sync.service';

@Injectable()
export class XpmIntegrationService {
  private readonly logger = new Logger(XpmIntegrationService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly oAuth: XpmOAuthService,
    private readonly repo: XpmRepository,
    private readonly sync: XpmSyncService,
    private readonly oAuthState: IntegrationOAuthStateService,
  ) { }

  private requireOwner(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client owner context required');
    return actor.clientId;
  }

  private encryptionKey(): string {
    const key = this.config.get<string>('integrations.encryptionKey')?.trim();
    if (!key) {
      throw new BadRequestException(
        'Integrations are not configured: set INTEGRATION_ENCRYPTION_KEY (64 hex chars) on the server.',
      );
    }
    return key;
  }

  // ─── OAuth ─────────────────────────────────────────────────────────────────

  async buildAuthorizeResponse(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const { codeVerifier, codeChallenge } = this.oAuth.generatePkce();
    const state = await this.oAuthState.createState({
      clientId,
      userId: actor.userId,
      provider: 'XPM',
      codeVerifier,
    });
    const url = this.oAuth.buildAuthorizeUrl(state, codeChallenge);

    // Store verifier in existing connection metadata (if any); cleared after exchange.
    // If no connection exists yet, caller must pass codeVerifier back via completeOAuth.
    await this.repo
      .patchMetadata(clientId, { pkceVerifier: codeVerifier })
      .catch(() => { });

    return { url, state, codeVerifier };
  }

  async completeOAuth(
    code: string,
    state: string,
    codeVerifier?: string,
  ): Promise<{ connected: boolean; orgName: string | null; orgId: string }> {
    const payload = await this.oAuthState.consumeState(state);
    if (!payload || payload.provider !== 'XPM') {
      throw new BadRequestException('Invalid or expired XPM OAuth state');
    }
    const { clientId, userId } = payload;

    let verifier = codeVerifier ?? '';
    if (!verifier) {
      verifier = payload.codeVerifier ?? '';
    }
    if (!verifier) {
      const existingConn = await this.repo.findConnection(clientId);
      const meta = existingConn?.metadata as Record<string, unknown> | null;
      verifier = (meta?.pkceVerifier as string) ?? '';
    }
    if (!verifier) {
      throw new BadRequestException(
        'PKCE verifier missing — restart the XPM connection flow.',
      );
    }

    const tokens = await this.oAuth.exchangeCodeForTokens(code, verifier);
    const tenants = await this.oAuth.fetchTenants(tokens.access_token);

    if (!tenants.length) {
      throw new BadRequestException(
        'No Xero Practice Manager organisations found. ' +
        'Ensure your Xero account has Practice Manager access and the app is approved for PM scopes.',
      );
    }

    // Use the first PM-enabled tenant. Users can reconnect to switch org.
    const tenant = tenants[0];
    const key = this.encryptionKey();
    const expiresAt = new Date(Date.now() + (tokens.expires_in ?? 1800) * 1000);

    await this.repo.upsertConnection({
      clientId,
      connectedByUserId: userId ?? null,
      externalOrgId: tenant.tenantId,
      externalOrgName: tenant.tenantName,
      accessTokenEnc: encryptIntegrationSecret(tokens.access_token, key),
      refreshTokenEnc: tokens.refresh_token
        ? encryptIntegrationSecret(tokens.refresh_token, key)
        : null,
      tokenExpiresAt: expiresAt,
      metadata: {
        tenantId: tenant.tenantId,
        tenantName: tenant.tenantName,
        tenantType: tenant.tenantType,
        connectedAt: new Date().toISOString(),
        onboarding: { step: 1, completedAt: null },
      },
    });

    // Fire-and-forget initial sync after connect
    this.sync
      .syncAll(clientId)
      .catch((e) =>
        this.logger.error({ msg: 'xpm_initial_sync_failed', clientId, error: String(e) }),
      );

    return { connected: true, orgName: tenant.tenantName, orgId: tenant.tenantId };
  }

  // ─── Disconnect ────────────────────────────────────────────────────────────

  async disconnect(actor: AuthenticatedUser): Promise<{ disconnected: boolean }> {
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnection(clientId);

    if (conn?.refreshTokenEnc) {
      try {
        const token = decryptIntegrationSecret(
          conn.refreshTokenEnc,
          this.encryptionKey(),
        );
        await this.oAuth.revokeToken(token);
      } catch {
        // Non-fatal — token revocation is best-effort
      }
    }

    await this.repo.deleteConnection(clientId);
    return { disconnected: true };
  }

  // ─── Status ────────────────────────────────────────────────────────────────

  async getConnectionStatus(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnection(clientId);

    if (!conn || conn.status === 'disconnected') {
      return { connected: false };
    }
    return {
      connected: true,
      provider: 'XPM',
      orgName: conn.externalOrgName,
      orgId: conn.externalOrgId,
      lastSyncAt: conn.lastSyncAt,
      lastSyncError: conn.lastSyncError,
      tokenExpiresAt: conn.tokenExpiresAt,
      metadata: conn.metadata,
    };
  }

  // ─── Sync ──────────────────────────────────────────────────────────────────

  async triggerSync(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    // Throws ConflictException (409) if a sync is already running for this client.
    return this.sync.syncAllLocked(clientId, 'manual');
  }

  // ─── Onboarding ────────────────────────────────────────────────────────────

  async getOnboardingStatus(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnection(clientId);
    if (!conn) return { connected: false, onboarding: null };
    const meta = (conn.metadata as Record<string, unknown>) ?? {};
    return { connected: true, onboarding: meta.onboarding ?? null };
  }

  async updateOnboardingStatus(
    actor: AuthenticatedUser,
    patch: { step?: number; data?: Record<string, unknown> },
  ) {
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnection(clientId);
    if (!conn) throw new BadRequestException('XPM is not connected');
    const meta = (conn.metadata as Record<string, unknown>) ?? {};
    const prevOnboarding = (meta.onboarding as Record<string, unknown>) ?? {};
    await this.repo.patchMetadata(clientId, {
      onboarding: { ...prevOnboarding, ...patch },
    });
    return { updated: true };
  }
}
