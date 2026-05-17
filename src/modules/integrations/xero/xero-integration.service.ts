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
import { PrismaService } from '../../../prisma/prisma.service';
import { encryptIntegrationSecret, decryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { QUEUE_INTEGRATION_SYNC } from '../../../queue/queue.constants';
import type { IntegrationSyncJobData } from '../../../queue/processors/integration-sync.processor';
import { IntegrationSyncOrchestratorService } from '../integration-sync-orchestrator.service';
import { IntegrationOAuthStateService } from '../integration-oauth-state.service';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationsRepository } from '../integrations.repository';
import { XeroRepository } from './xero.repository';
import { XeroCompanyRepository } from './xero-company.repository';
import { XeroLoggerService } from './xero-logger.service';
import { XeroOAuthService } from './xero-oauth.service';
import { CreateXeroInvoiceDto } from './dto/create-xero-invoice.dto';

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
    private readonly companyRepo: XeroCompanyRepository,
    private readonly xeroLogger: XeroLoggerService,
    private readonly prisma: PrismaService,
    @Optional()
    @InjectQueue(QUEUE_INTEGRATION_SYNC)
    private readonly syncQueue?: Queue<IntegrationSyncJobData>,
  ) { }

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

  // ─── OAuth ────────────────────────────────────────────────────────────────

  async buildAuthorizeResponse(actor: AuthenticatedUser) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);
    const { codeVerifier, codeChallenge } = this.xeroOAuth.generatePkce();
    const state = await this.oauthState.createState({
      clientId,
      userId: actor.userId,
      provider: 'XERO',
      codeVerifier,
    });
    const url = this.xeroOAuth.buildAuthorizeUrl(state, codeChallenge);

    // Store verifier in metadata — cleared after exchange
    // await this.repo.patchConnectionMetadata(clientId, IntegrationProvider.XERO, {
    //   pkceVerifier: codeVerifier,
    // }).catch(() => {
    //   // Connection may not exist yet — store in OAuth state payload instead
    // });

    return { url, state, codeVerifier };
  }

  async completeOAuth(code: string, state: string, codeVerifier?: string) {
    this.ensureXeroMarketplaceEnabled();
    const payload = await this.oauthState.consumeState(state);
    if (!payload || payload.provider !== 'XERO') {
      throw new BadRequestException('Invalid or expired OAuth state');
    }
    const encryptionKey = this.getEncryptionKey();

    // Resolve verifier from the explicit param first, then from the Redis state payload.
    // The state payload always contains codeVerifier (set in buildAuthorizeResponse).
    // If both are absent the OAuth session has expired — fail hard rather than sending
    // an empty verifier to Xero (which would produce a cryptic 400 from the token endpoint).
    const verifier = codeVerifier ?? (payload as any).codeVerifier ?? '';
    if (!verifier) {
      throw new BadRequestException(
        'OAuth session expired — PKCE verifier not found. Please restart the Xero connection flow.',
      );
    }

    const tokenData = await this.xeroOAuth.exchangeCodeForTokens(code, verifier);
    return this.connectFromOAuthTokens({
      clientId: payload.clientId,
      userId: payload.userId,
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresIn: tokenData.expires_in,
      connectNote: 'Connected via marketplace OAuth',
    });
  }

  /**
   * Persist Xero OAuth tokens as a marketplace connection (used by marketplace OAuth
   * and Sign in with Xero after login/signup).
   */
  async connectFromOAuthTokens(params: {
    clientId: string;
    userId: string;
    accessToken: string;
    refreshToken?: string;
    expiresIn?: number;
    connectNote?: string;
  }): Promise<{
    provider: 'XERO';
    tenantName: string;
    totalOrganisations: number;
  }> {
    this.ensureXeroMarketplaceEnabled();
    const encryptionKey = this.getEncryptionKey();
    const tenants = await this.xeroOAuth.fetchAllTenants(params.accessToken);
    if (!tenants.length) {
      throw new BadRequestException(
        'No Xero organisations found for this account. Connect a Xero organisation in Xero first.',
      );
    }
    const primary = tenants[0];
    const expiresAt = new Date(
      Date.now() + (params.expiresIn ?? 1800) * 1000,
    );
    const accessEnc = encryptIntegrationSecret(
      params.accessToken,
      encryptionKey,
    );
    const refreshEnc = params.refreshToken
      ? encryptIntegrationSecret(params.refreshToken, encryptionKey)
      : null;

    await this.repo.upsertConnection({
      where: {
        clientId_provider: {
          clientId: params.clientId,
          provider: 'XERO',
        },
      },
      create: {
        clientId: params.clientId,
        provider: 'XERO',
        connectedByUserId: params.userId,
        status: 'connected',
        externalOrgId: primary.tenantId,
        externalOrgName: primary.tenantName,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        metadata: { connectedAt: new Date().toISOString() },
      },
      update: {
        connectedByUserId: params.userId,
        status: 'connected',
        externalOrgId: primary.tenantId,
        externalOrgName: primary.tenantName,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        lastSyncError: null,
        metadata: { connectedAt: new Date().toISOString() },
      },
    });

    await this.companyRepo.upsertTenants(
      params.clientId,
      params.userId,
      tenants,
    );

    await this.xeroLogger.logEvent({
      clientId: params.clientId,
      userId: params.userId,
      event: 'CONNECT',
      status: 'success',
      meta: {
        triggeredBy: 'user',
        note:
          params.connectNote ??
          `Connected ${tenants.length} organisations`,
      },
    });

    this.logger.log({
      msg: 'xero_connected',
      clientId: params.clientId,
      tenants: tenants.map((t) => t.tenantId),
    });

    void this.scheduleInitialSync(params.clientId, params.userId);

    return {
      provider: 'XERO' as const,
      tenantName: primary.tenantName,
      totalOrganisations: tenants.length,
    };
  }

  async disconnect(actor: AuthenticatedUser) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);
    const encryptionKey = this.getEncryptionKey();
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);

    if (conn?.refreshTokenEnc) {
      const refreshPlain = decryptIntegrationSecret(conn.refreshTokenEnc, encryptionKey);
      await this.xeroOAuth.revokeToken(refreshPlain);
    }

    // Best-effort: unsubscribe Xero webhook subscription stored on this connection.
    if (conn) {
      const meta = (conn.metadata ?? {}) as Record<string, unknown>;
      const subscriptionId = typeof meta.webhookSubscriptionId === 'string' ? meta.webhookSubscriptionId : null;
      if (subscriptionId && conn.accessTokenEnc) {
        try {
          const access = decryptIntegrationSecret(conn.accessTokenEnc, encryptionKey);
          const res = await fetch(
            `https://api.xero.com/webhooks/subscriptions/${subscriptionId}`,
            {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${access}` },
            },
          );
          if (!res.ok) {
            this.logger.warn({
              msg: 'xero_webhook_unsubscribe_failed',
              clientId,
              subscriptionId,
              status: res.status,
            });
          }
        } catch (err) {
          this.logger.warn({
            msg: 'xero_webhook_unsubscribe_error',
            clientId,
            subscriptionId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    // Mark entity mappings as requiring re-sync so push operations recreate them
    // on reconnect rather than trying to update stale Xero IDs.
    await this.prisma.integrationEntityMapping.updateMany({
      where: { clientId, provider: IntegrationProvider.XERO },
      data: { syncStatus: 'error' },
    });

    await this.repo.deleteConnections(clientId, IntegrationProvider.XERO);
    await this.companyRepo.deactivateAll(clientId);

    await this.xeroLogger.logEvent({
      clientId,
      userId: actor.userId,
      event: 'DISCONNECT',
      status: 'success',
      meta: { triggeredBy: 'user' },
    });

    return { disconnected: true };
  }

  async getConnectionStatus(actor: AuthenticatedUser) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);
    if (!conn) {
      return {
        connected: false,
        connectionHealth: 'not_connected' as const,
        reconnectRequired: false,
        tokenFreshnessWindowMinutes: null,
        tenant: null,
        readiness: { accounting: false, practiceManager: false },
      };
    }
    const meta = (conn.metadata ?? {}) as Record<string, unknown>;
    const pmSync = meta.pmSync as { ok?: boolean } | undefined;
    const expiresAt = conn.tokenExpiresAt?.getTime() ?? 0;
    const remainingMs = Math.max(0, expiresAt - Date.now());
    const tokenFreshnessWindowMinutes = Math.floor(remainingMs / 60000);
    // Only set reconnectRequired when the connection is definitively needs_reauth.
    // Transient errors (network blip, 5xx from Xero) must not show the Reconnect button.
    const reconnectRequired = conn.status === 'needs_reauth';
    const connectionHealth =
      reconnectRequired || tokenFreshnessWindowMinutes <= 0
        ? 'degraded'
        : conn.lastSyncError
          ? 'warning'
          : 'healthy';

    const companies = await this.companyRepo.findAllForClient(clientId);

    return {
      connected: true,
      connectionHealth,
      reconnectRequired,
      tokenFreshnessWindowMinutes,
      tenant: { id: conn.externalOrgId, name: conn.externalOrgName },
      totalOrganisations: companies.length,
      readiness: { accounting: true, practiceManager: Boolean(pmSync?.ok) },
      lastSyncAt: conn.lastSyncAt,
      lastSyncError: conn.lastSyncError,
    };
  }

  // ─── Tenants ──────────────────────────────────────────────────────────────

  async listTenants(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    return this.companyRepo.findAll(clientId);
  }

  async refreshTenants(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);
    if (!conn) throw new BadRequestException('Xero is not connected');
    const access = await this.tokens.ensureXeroAccessToken(conn);
    const tenants = await this.xeroOAuth.fetchAllTenants(access);
    await this.companyRepo.upsertTenants(clientId, conn.connectedByUserId ?? undefined, tenants);
    return { tenants, updated: tenants.length };
  }

  async ignoreTenant(actor: AuthenticatedUser, tenantId: string) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.setIgnored(clientId, tenantId, true);
    return { ignored: true, tenantId };
  }

  async restoreTenant(actor: AuthenticatedUser, tenantId: string) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.setIgnored(clientId, tenantId, false);
    return { restored: true, tenantId };
  }

  // ─── Sync ─────────────────────────────────────────────────────────────────

  async triggerSyncAll(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    await this.scheduleInitialSync(clientId, actor.userId);
    return { queued: true };
  }

  async retrySyncAll(actor: AuthenticatedUser) {
    return this.triggerSyncAll(actor);
  }

  // ─── Contacts ─────────────────────────────────────────────────────────────

  async getContacts(
    clientId: string,
    opts: { search?: string; page?: number; limit?: number },
  ) {
    const { search, page = 1, limit = 50 } = opts;
    const skip = (page - 1) * limit;
    const [records, total] = await this.xeroRepo.findSyncedRecordsPage(
      clientId,
      'Contacts',
      skip,
      limit,
    );
    let data = records.map((r) => r.payload);
    if (search) {
      const q = search.toLowerCase();
      data = (data as any[]).filter((c: any) => {
        const name = (c.Name ?? c.name ?? '').toLowerCase();
        const email = (c.EmailAddress ?? c.emailAddress ?? '').toLowerCase();
        return name.includes(q) || email.includes(q);
      });
    }
    return { data, total, page, limit };
  }

  async getContactSuggestions(clientId: string, query: string) {
    const all = await this.xeroRepo.findSyncedRecordsAll(clientId, 'Contacts');
    const q = query.toLowerCase();
    return (all as any[])
      .map((r) => r.payload as any)
      .filter((c: any) => {
        const name = (c.Name ?? c.name ?? '').toLowerCase();
        const email = (c.EmailAddress ?? c.emailAddress ?? '').toLowerCase();
        return name.includes(q) || email.includes(q);
      })
      .slice(0, 20);
  }

  // ─── Accounts ─────────────────────────────────────────────────────────────

  async getAccounts(
    clientId: string,
    opts: {
      type?: string;
      status?: string;
      search?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const { type, status, search, page = 1, limit = 50 } = opts;
    const skip = (page - 1) * limit;
    const [records] = await this.xeroRepo.findSyncedRecordsPage(
      clientId,
      'Accounts',
      skip,
      1000,
    );
    let data = records.map((r) => r.payload as any);
    if (type) {
      const t = type.toUpperCase();
      data = data.filter((a: any) => (a.Type ?? a.type ?? '').toUpperCase() === t);
    }
    if (status) {
      const s = status.toUpperCase();
      data = data.filter((a: any) => (a.Status ?? a.status ?? '').toUpperCase() === s);
    }
    if (search) {
      const q = search.toLowerCase();
      data = data.filter((a: any) => {
        const name = (a.Name ?? a.name ?? '').toLowerCase();
        const code = (a.Code ?? a.code ?? '').toLowerCase();
        return name.includes(q) || code.includes(q);
      });
    }
    const paged = data.slice(skip, skip + limit);
    return { data: paged, total: data.length, page, limit };
  }

  async getAccountSummary(clientId: string) {
    const all = await this.xeroRepo.findSyncedRecordsAll(clientId, 'Accounts');
    const accounts = all.map((r) => r.payload as any);
    const active = accounts.filter((a: any) => (a.Status ?? a.status ?? '').toUpperCase() === 'ACTIVE');
    const archived = accounts.filter((a: any) => (a.Status ?? a.status ?? '').toUpperCase() === 'ARCHIVED');
    const bank = accounts.filter((a: any) => (a.Type ?? a.type ?? '').toUpperCase() === 'BANK');
    const income = accounts.filter((a: any) => (a.Type ?? a.type ?? '').toUpperCase() === 'REVENUE');
    const expense = accounts.filter((a: any) => ['EXPENSE', 'OVERHEADS', 'DIRECTCOSTS'].includes((a.Type ?? '').toUpperCase()));
    const asset = accounts.filter((a: any) => ['CURRLIAB', 'LIABILITY', 'OTHERINCOME', 'FIXED', 'CURRENT', 'DEPRECIATN', 'NONCURRENT'].includes((a.Type ?? '').toUpperCase()));
    return {
      total: accounts.length,
      active: active.length,
      archived: archived.length,
      bank: bank.length,
      income: income.length,
      expense: expense.length,
      asset: asset.length,
    };
  }

  // ─── Bank Transactions ────────────────────────────────────────────────────

  async getBankTransactions(
    clientId: string,
    opts: { search?: string; page?: number; limit?: number },
  ) {
    const { search, page = 1, limit = 50 } = opts;
    const skip = (page - 1) * limit;
    const [records, total] = await this.xeroRepo.findSyncedRecordsPage(
      clientId,
      'BankTransactions',
      skip,
      limit,
    );
    void total;
    let data = records.map((r) => r.payload as any);
    if (search) {
      const q = search.toLowerCase();
      data = data.filter((t: any) => {
        const ref = (t.Reference ?? t.reference ?? '').toLowerCase();
        const type = (t.Type ?? t.type ?? '').toLowerCase();
        return ref.includes(q) || type.includes(q);
      });
    }
    return { data, total, page, limit };
  }

  // ─── Reports ──────────────────────────────────────────────────────────────

  async getNetProfit(clientId: string, _tenantId?: string) {
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);
    if (!conn) throw new BadRequestException('Xero is not connected');
    const all = await this.xeroRepo.findSyncedRecordsAll(clientId, 'Reports/ProfitAndLoss');
    const report = all[0]?.payload as any;
    return report ?? null;
  }

  async getBalanceSheet(clientId: string, _tenantId?: string) {
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);
    if (!conn) throw new BadRequestException('Xero is not connected');
    const all = await this.xeroRepo.findSyncedRecordsAll(clientId, 'Reports/BalanceSheet');
    const report = all[0]?.payload as any;
    return report ?? null;
  }

  async getProfitAndLoss(clientId: string) {
    const all = await this.xeroRepo.findSyncedRecordsAll(clientId, 'Reports/ProfitAndLoss');
    return all.map((r) => r.payload);
  }

  async getPAndLOverview(clientId: string) {
    return this.getProfitAndLoss(clientId);
  }

  // ─── Onboarding ───────────────────────────────────────────────────────────

  async getOnboardingStatus(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);
    if (!conn) {
      return {
        currentStep: 0,
        isSkipped: false,
        completedSteps: [],
        status: 'none',
        lastUpdated: null,
      };
    }
    const meta = (conn.metadata ?? {}) as Record<string, unknown>;
    const onboarding = (meta.xeroOnboarding ?? {}) as Record<string, unknown>;
    return {
      currentStep: (onboarding.currentStep as number) ?? 0,
      isSkipped: (onboarding.isSkipped as boolean) ?? false,
      completedSteps: (onboarding.completedSteps as string[]) ?? [],
      status: (onboarding.status as string) ?? 'none',
      lastUpdated: (onboarding.lastUpdated as string) ?? null,
    };
  }

  async updateOnboardingStatus(
    actor: AuthenticatedUser,
    dto: {
      currentStep?: number;
      isSkipped?: boolean;
      completedSteps?: string[];
      status?: string;
    },
  ) {
    const clientId = this.requireOwner(actor);
    const existing = await this.getOnboardingStatus(actor);
    const updated = {
      ...existing,
      ...dto,
      lastUpdated: new Date().toISOString(),
    };
    await this.repo.patchConnectionMetadata(clientId, IntegrationProvider.XERO, {
      xeroOnboarding: updated,
    });
    return updated;
  }

  // ─── Invoices ─────────────────────────────────────────────────────────────

  async createDraftInvoice(actor: AuthenticatedUser, dto: CreateXeroInvoiceDto) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);
    if (!conn?.externalOrgId) {
      throw new BadRequestException('Xero is not connected for this workspace.');
    }
    const tenantId = conn.externalOrgId;
    const access = await this.tokens.ensureXeroAccessToken(conn);
    const expiresIn = Math.max(
      0,
      Math.floor(((conn.tokenExpiresAt?.getTime() ?? Date.now()) - Date.now()) / 1000),
    );
    // Use the shared SDK factory — properly async, no race condition
    const xero = await this.xeroOAuth.buildClient(access, undefined, expiresIn);

    const date = new Date().toISOString().slice(0, 10);
    const dueDate = dto.dueDate ? new Date(dto.dueDate).toISOString().slice(0, 10) : undefined;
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

  // ─── Single record lookups ────────────────────────────────────────────────

  async findSyncedRecord(clientId: string, resourceType: string, externalId: string) {
    const all = await this.xeroRepo.findSyncedRecordsAll(clientId, resourceType);
    return (all as any[]).find((r: any) => r.externalId === externalId)?.payload ?? null;
  }

  // ─── Organisation Mapping ─────────────────────────────────────────────────

  async getUnmappedCompanies(clientId: string) {
    const companies = await this.companyRepo.findAll(clientId);
    return companies.filter((c: { isIgnored: boolean }) => !c.isIgnored);
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────

  private async scheduleInitialSync(clientId: string, userId: string): Promise<void> {
    try {
      if (this.syncQueue) {
        // Stable jobId: BullMQ will not enqueue a second job while one with the
        // same ID is already waiting or active, preventing cron + manual overlap.
        const jobId = `XERO:${clientId}:full`;
        await this.syncQueue.add(
          'sync_XERO',
          {
            clientId,
            provider: IntegrationProvider.XERO,
            jobType: 'full',
            requestedByUserId: userId,
          } satisfies IntegrationSyncJobData,
          { jobId, removeOnComplete: 500, removeOnFail: 1000 },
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
      this.logger.warn({ msg: 'xero_initial_sync_schedule_failed', clientId, message });
    }
  }
}
