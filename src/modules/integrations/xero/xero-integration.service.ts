import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { IntegrationProvider } from '@prisma/client';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { encryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { QUEUE_INTEGRATION_SYNC } from '../../../queue/queue.constants';
import type { IntegrationSyncJobData } from '../../../queue/processors/integration-sync.processor';
import { IntegrationSyncOrchestratorService } from '../integration-sync-orchestrator.service';
import { IntegrationOAuthStateService } from '../integration-oauth-state.service';
import { IntegrationsRepository } from '../integrations.repository';
import { XeroOAuthService } from './xero-oauth.service';

@Injectable()
export class XeroIntegrationService {
  private readonly logger = new Logger(XeroIntegrationService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly oauthState: IntegrationOAuthStateService,
    private readonly syncOrchestrator: IntegrationSyncOrchestratorService,
    @Optional()
    @InjectQueue(QUEUE_INTEGRATION_SYNC)
    private readonly syncQueue?: Queue<IntegrationSyncJobData>,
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
      provider: 'XERO',
    });
    const url = this.xeroOAuth.buildAuthorizeUrl(state);
    return { url, state };
  }

  async completeOAuth(code: string, state: string) {
    const payload = await this.oauthState.consumeState(state);
    if (!payload || payload.provider !== 'XERO') {
      throw new BadRequestException('Invalid or expired OAuth state');
    }
    const encryptionKey = this.getEncryptionKey();
    const tokens = await this.xeroOAuth.exchangeCodeForTokens(code);
    const tenant = await this.xeroOAuth.fetchFirstTenant(tokens.access_token);
    const expiresAt = new Date(Date.now() + (tokens.expires_in ?? 1800) * 1000);
    const accessEnc = encryptIntegrationSecret(
      tokens.access_token,
      encryptionKey,
    );
    const refreshEnc = tokens.refresh_token
      ? encryptIntegrationSecret(tokens.refresh_token, encryptionKey)
      : null;

    await this.repo.upsertConnection({
      where: {
        clientId_provider: { clientId: payload.clientId, provider: 'XERO' },
      },
      create: {
        clientId: payload.clientId,
        provider: 'XERO',
        connectedByUserId: payload.userId,
        status: 'connected',
        externalOrgId: tenant.tenantId,
        externalOrgName: tenant.tenantName,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        metadata: { connectedAt: new Date().toISOString() },
      },
      update: {
        connectedByUserId: payload.userId,
        status: 'connected',
        externalOrgId: tenant.tenantId,
        externalOrgName: tenant.tenantName,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        lastSyncError: null,
      },
    });

    this.logger.log({
      msg: 'xero_connected',
      clientId: payload.clientId,
      tenantId: tenant.tenantId,
    });

    void this.scheduleInitialSync(payload.clientId, payload.userId);

    return { provider: 'XERO' as const, tenantName: tenant.tenantName };
  }

  /**
   * OAuth only stores tokens — accounting data comes from sync (Contacts, Invoices, …).
   * Queue a background job when BullMQ is available; otherwise run one full sync inline
   * (e.g. dev without Redis worker).
   */
  private async scheduleInitialSync(
    clientId: string,
    userId: string,
  ): Promise<void> {
    try {
      if (this.syncQueue) {
        const jobId = `XERO:${clientId}:${randomUUID()}`;
        await this.syncQueue.add(
          'sync_XERO',
          {
            clientId,
            provider: IntegrationProvider.XERO,
            jobType: 'full',
            requestedByUserId: userId,
          } satisfies IntegrationSyncJobData,
          {
            jobId,
            removeOnComplete: 500,
            removeOnFail: 1000,
          },
        );
        this.logger.log({ msg: 'xero_initial_sync_queued', clientId, jobId });
        return;
      }

      await this.syncOrchestrator.run({
        clientId,
        provider: IntegrationProvider.XERO,
        jobType: 'full',
        requestedByUserId: userId,
      });
      this.logger.log({ msg: 'xero_initial_sync_inline_ok', clientId });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn({
        msg: 'xero_initial_sync_schedule_failed',
        clientId,
        message,
      });
    }
  }
}
