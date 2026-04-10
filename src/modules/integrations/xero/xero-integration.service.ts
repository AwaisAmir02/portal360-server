import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { XeroClient } from 'xero-node';
import { IntegrationProvider } from '@prisma/client';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { encryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { QUEUE_INTEGRATION_SYNC } from '../../../queue/queue.constants';
import type { IntegrationSyncJobData } from '../../../queue/processors/integration-sync.processor';
import { IntegrationSyncOrchestratorService } from '../integration-sync-orchestrator.service';
import { IntegrationOAuthStateService } from '../integration-oauth-state.service';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationsRepository } from '../integrations.repository';
import { XeroRepository } from './xero.repository';
import { CreateXeroInvoiceDto } from './dto/create-xero-invoice.dto';
import { XeroOAuthService } from './xero-oauth.service';
import { resolveXeroScopesArray, resolveXeroScopesString } from './xero-scopes';

@Injectable()
export class XeroIntegrationService {
  private readonly logger = new Logger(XeroIntegrationService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly oauthState: IntegrationOAuthStateService,
    private readonly syncOrchestrator: IntegrationSyncOrchestratorService,
    private readonly tokens: IntegrationTokenService,
    private readonly xeroRepo: XeroRepository,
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

  private ensureXeroMarketplaceEnabled(): void {
    const enabled =
      this.config.get<string>('XERO_MARKETPLACE_ENABLED')?.trim() ?? 'true';
    if (enabled.toLowerCase() === 'false') {
      throw new BadRequestException('xero_marketplace_disabled');
    }
  }

  async buildAuthorizeResponse(actor: AuthenticatedUser) {
    this.ensureXeroMarketplaceEnabled();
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
    this.ensureXeroMarketplaceEnabled();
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

  async getConnectionStatus(actor: AuthenticatedUser) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      IntegrationProvider.XERO,
    );
    if (!conn) {
      return {
        connected: false,
        connectionHealth: 'not_connected' as const,
        reconnectRequired: false,
        tokenFreshnessWindowMinutes: null,
        tenant: null,
        readiness: {
          accounting: false,
          practiceManager: false,
        },
      };
    }
    const meta = (conn.metadata ?? {}) as Record<string, unknown>;
    const pmSync = meta.pmSync as { ok?: boolean } | undefined;
    const expiresAt = conn.tokenExpiresAt?.getTime() ?? 0;
    const remainingMs = Math.max(0, expiresAt - Date.now());
    const tokenFreshnessWindowMinutes = Math.floor(remainingMs / 60000);
    const reconnectRequired =
      Boolean(conn.lastSyncError) &&
      /refresh token|invalid_grant|reconnect/i.test(conn.lastSyncError ?? '');
    const connectionHealth =
      reconnectRequired || tokenFreshnessWindowMinutes <= 0
        ? 'degraded'
        : conn.lastSyncError
          ? 'warning'
          : 'healthy';
    return {
      connected: true,
      connectionHealth,
      reconnectRequired,
      tokenFreshnessWindowMinutes,
      tenant: {
        id: conn.externalOrgId,
        name: conn.externalOrgName,
      },
      readiness: {
        accounting: true,
        practiceManager: Boolean(pmSync?.ok),
      },
      lastSyncAt: conn.lastSyncAt,
      lastSyncError: conn.lastSyncError,
    };
  }

  async createDraftInvoice(actor: AuthenticatedUser, dto: CreateXeroInvoiceDto) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      IntegrationProvider.XERO,
    );
    if (!conn?.externalOrgId) {
      throw new BadRequestException('Xero is not connected for this workspace.');
    }
    const tenantId = conn.externalOrgId;
    const access = await this.tokens.ensureXeroAccessToken(conn);
    const xero = new XeroClient({
      clientId: this.config.get<string>('integrations.xero.clientId')?.trim() ?? '',
      clientSecret:
        this.config.get<string>('integrations.xero.clientSecret')?.trim() ?? '',
      redirectUris: [
        this.config.get<string>('integrations.xero.redirectUri')?.trim() ?? '',
      ].filter(Boolean),
      scopes: resolveXeroScopesArray(),
    });
    await xero.initialize();
    await xero.setTokenSet({
      access_token: access,
      expires_in: Math.max(
        0,
        Math.floor(((conn.tokenExpiresAt?.getTime() ?? Date.now()) - Date.now()) / 1000),
      ),
      token_type: 'Bearer',
      scope: resolveXeroScopesString().split(/\s+/).filter(Boolean),
    } as any);

    const date = new Date().toISOString().slice(0, 10);
    const dueDate = dto.dueDate
      ? new Date(dto.dueDate).toISOString().slice(0, 10)
      : undefined;
    const createResp = (await xero.accountingApi.createInvoices(tenantId, {
      invoices: [
        {
          type: 'ACCREC',
          status: 'DRAFT',
          date,
          dueDate,
          reference: dto.reference?.trim() || undefined,
          contact: { contactID: dto.contactId.trim() },
          lineItems: [
            {
              description: dto.description.trim(),
              quantity: 1,
              unitAmount: Number(dto.amount),
              accountCode: '200',
            },
          ],
        } as any,
      ],
    } as any)) as any;

    const created =
      createResp?.body?.invoices?.[0] ??
      createResp?.body?.Invoices?.[0] ??
      null;
    if (!created) {
      throw new BadRequestException('Xero did not return created invoice details.');
    }

    // Mirror created invoice immediately to synced table so Billing tab shows it.
    await this.xeroRepo.upsertSyncedResourcePage(clientId, 'Invoices', [created as Record<string, unknown>]);
    await this.repo.updateManyLastSync(clientId, IntegrationProvider.XERO, {
      lastSyncAt: new Date(),
      lastSyncError: null,
    });

    return {
      created: true as const,
      invoiceId: created.invoiceID ?? created.InvoiceID ?? null,
      invoiceNumber: created.invoiceNumber ?? created.InvoiceNumber ?? null,
      status: created.status ?? created.Status ?? 'DRAFT',
    };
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
