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
import { MyobOAuthService } from './myob-oauth.service';

@Injectable()
export class MyobIntegrationService {
  private readonly logger = new Logger(MyobIntegrationService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly myobOAuth: MyobOAuthService,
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
      provider: 'MYOB',
    });
    const url = this.myobOAuth.buildAuthorizeUrl(state);
    return { url, state };
  }

  async completeOAuth(code: string, state: string) {
    const payload = await this.oauthState.consumeState(state);
    if (!payload || payload.provider !== 'MYOB') {
      throw new BadRequestException('Invalid or expired OAuth state');
    }
    const encryptionKey = this.getEncryptionKey();
    const tokens = await this.myobOAuth.exchangeCodeForTokens(code);
    const files = await this.myobOAuth.fetchCompanyFiles(tokens.access_token);
    if (!files.length) {
      throw new BadRequestException(
        'No MYOB company files found for this account.',
      );
    }
    const first = files[0];
    const expiresAt = new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000);
    const accessEnc = encryptIntegrationSecret(
      tokens.access_token,
      encryptionKey,
    );
    const refreshEnc = tokens.refresh_token
      ? encryptIntegrationSecret(tokens.refresh_token, encryptionKey)
      : null;
    const metadata = {
      companyFileId: first.Id,
      companyFileName: first.Name,
      companyFileUri: first.Uri,
    };

    await this.repo.upsertConnection({
      where: {
        clientId_provider: { clientId: payload.clientId, provider: 'MYOB' },
      },
      create: {
        clientId: payload.clientId,
        provider: 'MYOB',
        connectedByUserId: payload.userId,
        status: 'connected',
        externalOrgId: first.Id,
        externalOrgName: first.Name,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        metadata,
      },
      update: {
        connectedByUserId: payload.userId,
        status: 'connected',
        externalOrgId: first.Id,
        externalOrgName: first.Name,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        metadata,
        lastSyncError: null,
      },
    });

    this.logger.log({
      msg: 'myob_connected',
      clientId: payload.clientId,
      companyFileId: first.Id,
    });
    return { provider: 'MYOB' as const, companyFileName: first.Name };
  }
}
