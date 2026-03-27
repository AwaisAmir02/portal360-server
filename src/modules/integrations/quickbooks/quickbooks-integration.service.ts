import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { encryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { IntegrationOAuthStateService } from '../integration-oauth-state.service';
import { IntegrationsRepository } from '../integrations.repository';
import { QuickbooksOAuthService } from './quickbooks-oauth.service';

@Injectable()
export class QuickbooksIntegrationService {
  private readonly logger = new Logger(QuickbooksIntegrationService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly qbOAuth: QuickbooksOAuthService,
    private readonly oauthState: IntegrationOAuthStateService,
  ) {}

  private requireOwner(actor: AuthenticatedUser): string {
    if (!actor.clientId)
      throw new ForbiddenException('Client owner context required');
    return actor.clientId;
  }

  private getEncryptionKey(): string {
    const key = this.config.get<string>('integrations.encryptionKey')?.trim();
    if (!key) {
      throw new BadRequestException(
        'Integrations are not configured: set INTEGRATION_ENCRYPTION_KEY (64 hex chars) on the server.',
      );
    }
    return key;
  }

  async buildAuthorizeResponse(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const state = await this.oauthState.createState({
      clientId,
      userId: actor.userId,
      provider: 'QUICKBOOKS',
    });
    const url = this.qbOAuth.buildAuthorizeUrl(state);
    return { url, state };
  }

  async completeOAuth(
    code: string,
    state: string,
    realmId: string | undefined,
  ) {
    const trimmedRealm = realmId?.trim();
    if (!trimmedRealm) {
      throw new BadRequestException(
        'realmId is required (Intuit appends ?realmId= to the QuickBooks redirect URL).',
      );
    }
    const payload = await this.oauthState.consumeState(state);
    if (!payload || payload.provider !== 'QUICKBOOKS') {
      throw new BadRequestException('Invalid or expired OAuth state');
    }
    const encryptionKey = this.getEncryptionKey();
    const tokens = await this.qbOAuth.exchangeCodeForTokens(code);
    const expiresAt = new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000);
    const accessEnc = encryptIntegrationSecret(
      tokens.access_token,
      encryptionKey,
    );
    const refreshEnc = tokens.refresh_token
      ? encryptIntegrationSecret(tokens.refresh_token, encryptionKey)
      : null;
    const useSandbox =
      this.config.get<boolean>('integrations.quickbooks.useSandbox') !== false;

    await this.repo.upsertConnection({
      where: {
        clientId_provider: {
          clientId: payload.clientId,
          provider: 'QUICKBOOKS',
        },
      },
      create: {
        clientId: payload.clientId,
        provider: 'QUICKBOOKS',
        connectedByUserId: payload.userId,
        status: 'connected',
        externalOrgId: trimmedRealm,
        externalOrgName: null,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        metadata: { useSandbox },
      },
      update: {
        connectedByUserId: payload.userId,
        status: 'connected',
        externalOrgId: trimmedRealm,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        lastSyncError: null,
        metadata: { useSandbox },
      },
    });

    this.logger.log({
      msg: 'quickbooks_connected',
      clientId: payload.clientId,
      realmId: trimmedRealm,
    });
    return { provider: 'QUICKBOOKS' as const, realmId: trimmedRealm };
  }
}
