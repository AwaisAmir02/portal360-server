import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import {
  EmailAccountProvider,
  EmailAccountStatus,
  IntegrationProvider,
} from '@prisma/client';
import { encryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../../prisma/prisma.service';
import { emailAccountSettingsCreateData } from '../../email-center/email-account-settings';
import { IntegrationOAuthStateService } from '../integration-oauth-state.service';
import { IntegrationsRepository } from '../integrations.repository';
import { GmailOAuthService } from './gmail-oauth.service';

@Injectable()
export class GmailIntegrationService {
  private readonly logger = new Logger(GmailIntegrationService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly gmailOAuth: GmailOAuthService,
    private readonly oauthState: IntegrationOAuthStateService,
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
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

  private async resolveSharedMailboxId(
    clientId: string,
    sharedMailboxId?: string | null,
  ): Promise<string | null> {
    const trimmed = sharedMailboxId?.trim();
    if (!trimmed) return null;
    const mailbox = await this.prisma.sharedMailbox.findFirst({
      where: { id: trimmed, clientId, isActive: true },
      select: { id: true },
    });
    if (!mailbox) {
      throw new BadRequestException('Shared mailbox not found');
    }
    return mailbox.id;
  }

  async buildAuthorizeResponse(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const state = await this.oauthState.createState({
      clientId,
      userId: actor.userId,
      provider: IntegrationProvider.GMAIL,
    });
    const url = this.gmailOAuth.buildAuthorizeUrl(state);
    return { url, state };
  }

  async completeOAuth(code: string, state: string) {
    const payload = await this.oauthState.consumeState(state);
    if (!payload || payload.provider !== IntegrationProvider.GMAIL) {
      throw new BadRequestException('Invalid or expired OAuth state');
    }
    const encryptionKey = this.getEncryptionKey();
    const tokens = await this.gmailOAuth.exchangeCodeForTokens(code);
    const emailAddr = await this.gmailOAuth.fetchProfileEmail(
      tokens.access_token,
    );
    const expiresAt = new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000);
    const accessEnc = encryptIntegrationSecret(
      tokens.access_token,
      encryptionKey,
    );
    const refreshEnc = tokens.refresh_token
      ? encryptIntegrationSecret(tokens.refresh_token, encryptionKey)
      : null;
    const sharedMailboxId = await this.resolveSharedMailboxId(
      payload.clientId,
      payload.sharedMailboxId,
    );

    await this.repo.upsertConnection({
      where: {
        clientId_provider: { clientId: payload.clientId, provider: 'GMAIL' },
      },
      create: {
        clientId: payload.clientId,
        provider: 'GMAIL',
        connectedByUserId: payload.userId,
        status: 'connected',
        externalOrgId: emailAddr,
        externalOrgName: emailAddr,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        metadata: { connectedAt: new Date().toISOString() },
      },
      update: {
        connectedByUserId: payload.userId,
        status: 'connected',
        externalOrgId: emailAddr,
        externalOrgName: emailAddr,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc ?? undefined,
        tokenExpiresAt: expiresAt,
        lastSyncError: null,
      },
    });

    this.logger.log({
      msg: 'gmail_connected',
      clientId: payload.clientId,
      mailbox: emailAddr,
    });

    if (payload.source === 'email_center') {
      const isFirst =
        (await this.prisma.emailAccount.count({
          where: { clientId: payload.clientId, userId: payload.userId },
        })) === 0;
      const upserted = await this.prisma.emailAccount.upsert({
        where: {
          clientId_userId_emailAddress: {
            clientId: payload.clientId,
            userId: payload.userId,
            emailAddress: emailAddr.toLowerCase(),
          },
        },
        create: {
          clientId: payload.clientId,
          userId: payload.userId,
          provider: EmailAccountProvider.GMAIL,
          emailAddress: emailAddr.toLowerCase(),
          displayName: emailAddr,
          accessTokenEnc: accessEnc,
          refreshTokenEnc: refreshEnc,
          tokenExpiresAt: expiresAt,
          ...emailAccountSettingsCreateData(payload.emailAccountSettings ?? {}),
          sharedMailboxId,
          isShared: Boolean(sharedMailboxId),
          isDefault: isFirst,
          status: EmailAccountStatus.ACTIVE,
        },
        update: {
          accessTokenEnc: accessEnc,
          refreshTokenEnc: refreshEnc ?? undefined,
          tokenExpiresAt: expiresAt,
          ...emailAccountSettingsCreateData(payload.emailAccountSettings ?? {}),
          sharedMailboxId,
          isShared: Boolean(sharedMailboxId),
          status: EmailAccountStatus.ACTIVE,
          lastSyncError: null,
        },
      });

      // Register Gmail Watch for real-time push notifications (non-blocking)
      void (async () => {
        try {
          // Use string token to avoid circular import at module load time
          const webhookSvc = this.moduleRef.get<{
            setupGmailWatch(id: string): Promise<void>;
          }>('EmailWebhookService', { strict: false });
          await webhookSvc.setupGmailWatch(upserted.id);
        } catch {
          // Non-fatal — fallback polling will handle it
        }
      })();

      return {
        provider: 'GMAIL' as const,
        mailbox: emailAddr,
        redirectPath: payload.redirectPath ?? '/communicationcenter',
      };
    }

    return { provider: 'GMAIL' as const, mailbox: emailAddr };
  }
}
