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
import { buildIntegrationRecordDetail } from '../mapping/integration-detail.builder';
import { integrationDetailToDto } from '../mapping/integration-detail.serialize';
import { mapSyncedPayloadToListSummary } from '../mapping/synced-record-list.mapper';
import { XeroSnapshotService, type XeroListResource } from './xero-snapshot.service';
import { XeroClient } from 'xero-node';
import { getXeroScopeDescriptions } from './xero-scopes';
import { parseXeroBaseCurrency } from './xero-data-integrity.util';
import {
  mergeXeroAccountingSettings,
  parseXeroAccountingSettings,
  xeroAccountingSettingsMetadataPatch,
  type XeroAccountingSettings,
} from './xero-accounting-settings.util';
import type { UpdateXeroAccountingSettingsDto } from './dto/xero-accounting-settings.dto';
import type { CreateXeroItemDto } from './dto/create-xero-item.dto';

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
    private readonly snapshot: XeroSnapshotService,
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

    const newTenantIds = await this.companyRepo.upsertTenants(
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
      newTenants: newTenantIds,
    });

    if (newTenantIds.length > 0) {
      void this.scheduleInitialSync(params.clientId, params.userId);
    }

    return {
      provider: 'XERO' as const,
      tenantName: primary.tenantName,
      totalOrganisations: tenants.length,
    };
  }

  async disconnect(actor: AuthenticatedUser) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);
    await this.disconnectForClient(clientId, 'user', actor.userId);
    return { disconnected: true };
  }

  /** System-initiated disconnect (subscription churn, admin action). */
  async disconnectForClient(
    clientId: string,
    triggeredBy: string,
    userId?: string,
  ): Promise<void> {
    this.ensureXeroMarketplaceEnabled();
    const encryptionKey = this.getEncryptionKey();
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);

    if (conn?.refreshTokenEnc) {
      const refreshPlain = decryptIntegrationSecret(conn.refreshTokenEnc, encryptionKey);
      await this.xeroOAuth.revokeToken(refreshPlain);
    }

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

    await this.prisma.integrationEntityMapping.updateMany({
      where: { clientId, provider: IntegrationProvider.XERO },
      data: { syncStatus: 'error' },
    });

    await this.repo.deleteConnections(clientId, IntegrationProvider.XERO);
    await this.companyRepo.deactivateAll(clientId);

    await this.xeroLogger.logEvent({
      clientId,
      userId,
      event: 'DISCONNECT',
      status: 'success',
      meta: { triggeredBy },
    });
  }

  getOAuthScopeDescriptions() {
    this.ensureXeroMarketplaceEnabled();
    return { scopes: getXeroScopeDescriptions() };
  }

  async getAccountingSettings(actor: AuthenticatedUser) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);
    if (!conn) {
      return { connected: false as const, settings: {} as XeroAccountingSettings };
    }
    return {
      connected: true as const,
      settings: parseXeroAccountingSettings(conn.metadata),
    };
  }

  async updateAccountingSettings(
    actor: AuthenticatedUser,
    dto: UpdateXeroAccountingSettingsDto,
  ) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);
    if (!conn) {
      throw new BadRequestException('Xero is not connected for this workspace.');
    }
    const settings = mergeXeroAccountingSettings(conn.metadata, dto);
    await this.repo.patchConnectionMetadata(
      clientId,
      IntegrationProvider.XERO,
      xeroAccountingSettingsMetadataPatch(settings),
    );
    return { settings };
  }

  async getAccountingSettingsForClient(clientId: string): Promise<XeroAccountingSettings> {
    const conn = await this.repo.findConnectionByClientProvider(clientId, IntegrationProvider.XERO);
    if (!conn) return {};
    return parseXeroAccountingSettings(conn.metadata);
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
        readiness: { accounting: false, practiceManager: false },
      };
    }
    let current = conn;
    try {
      await this.tokens.ensureXeroAccessToken(conn);
      const refreshed = await this.repo.findConnectionByClientProvider(
        clientId,
        IntegrationProvider.XERO,
      );
      if (refreshed) current = refreshed;
    } catch (err: unknown) {
      this.logger.warn({
        msg: 'xero_status_token_refresh_failed',
        clientId,
        error: err instanceof Error ? err.message : String(err),
      });
      const refreshed = await this.repo.findConnectionByClientProvider(
        clientId,
        IntegrationProvider.XERO,
      );
      if (refreshed) current = refreshed;
    }

    const meta = (current.metadata ?? {}) as Record<string, unknown>;
    const pmSync = meta.pmSync as { ok?: boolean } | undefined;
    const expiresAt = current.tokenExpiresAt?.getTime() ?? 0;
    const remainingMs = Math.max(0, expiresAt - Date.now());
    const tokenFreshnessWindowMinutes = Math.ceil(remainingMs / 60000);
    const reconnectRequired = current.status === 'needs_reauth';
    const connectionHealth = reconnectRequired
      ? 'degraded'
      : current.lastSyncError
        ? 'warning'
        : 'healthy';

    const companies = await this.companyRepo.findAllForClient(clientId);

    return {
      connected: true,
      connectionHealth,
      reconnectRequired,
      tokenFreshnessWindowMinutes,
      tenant: { id: current.externalOrgId, name: current.externalOrgName },
      totalOrganisations: companies.length,
      readiness: { accounting: true, practiceManager: Boolean(pmSync?.ok) },
      lastSyncAt: current.lastSyncAt,
      lastSyncError: current.lastSyncError,
      baseCurrencyCode: parseXeroBaseCurrency(meta) ?? null,
    };
  }

  // ─── Tenants ──────────────────────────────────────────────────────────────

  async listTenants(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.ensureSinglePrimary(clientId);
    return this.companyRepo.findAll(clientId);
  }

  async listTenantsWithStats(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.ensureSinglePrimary(clientId);
    return this.companyRepo.findAllWithStats(clientId);
  }

  async getCachedTenants(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    return this.companyRepo.findCachedTenants(clientId);
  }

  async disconnectTenant(actor: AuthenticatedUser, tenantId: string) {
    this.ensureXeroMarketplaceEnabled();
    const clientId = this.requireOwner(actor);

    await this.prisma.xeroCompanyConnection.updateMany({
      where: { clientId, tenantId },
      data: { isActive: false, isIgnored: true },
    });

    await this.companyRepo.ensureSinglePrimary(clientId);
    const remaining = await this.companyRepo.findAllForClient(clientId);
    if (remaining.length > 0 && !remaining.some((c) => c.isPrimary)) {
      await this.companyRepo.setPrimary(clientId, remaining[0].tenantId);
      await this.repo.updateConnectionExternalOrg(clientId, IntegrationProvider.XERO, {
        externalOrgId: remaining[0].tenantId,
        externalOrgName: remaining[0].tenantName ?? 'Unknown',
      });
    }

    await this.xeroLogger.logEvent({
      clientId,
      userId: actor.userId,
      event: 'TENANT_DISCONNECT',
      status: 'success',
      meta: { tenantId, triggeredBy: 'user' },
    });

    if (remaining.length === 0) {
      await this.disconnectForClient(clientId, 'user', actor.userId);
      return { disconnected: true, fullDisconnect: true };
    }

    return { disconnected: true, tenantId, remainingTenants: remaining.length };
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
    await this.companyRepo.ensureSinglePrimary(clientId);
    const companies = await this.companyRepo.findAllForClient(clientId);
    if (companies.length > 0 && !companies.some((c) => c.isPrimary)) {
      await this.companyRepo.setPrimary(clientId, companies[0].tenantId);
    }
    return { ignored: true, tenantId };
  }

  async restoreTenant(actor: AuthenticatedUser, tenantId: string) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.setIgnored(clientId, tenantId, false);
    return { restored: true, tenantId };
  }

  async setTenantIgnored(actor: AuthenticatedUser, tenantId: string, ignored: boolean) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.setIgnored(clientId, tenantId, ignored);
    return { updated: true };
  }

  async setPrimaryTenant(actor: AuthenticatedUser, tenantId: string) {
    const clientId = this.requireOwner(actor);
    const updated = await this.companyRepo.setPrimary(clientId, tenantId);
    if (updated) {
      await this.repo.updateConnectionExternalOrg(clientId, IntegrationProvider.XERO, {
        externalOrgId: updated.tenantId,
        externalOrgName: updated.tenantName ?? 'Unknown',
      });
      void this.scheduleInitialSync(clientId, actor.userId);
    }
    return { updated: Boolean(updated) };
  }

  private toDateValue(value: unknown): Date | null {
    if (!value) return null;
    if (value instanceof Date) return value;
    if (typeof value === 'string') {
      const s = value.trim();
      const jsonMatch = s.match(/\/Date\((\d+)(?:[+-]\d+)?\)\//);
      if (jsonMatch?.[1]) return new Date(Number(jsonMatch[1]));
      const d = new Date(s);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof value === 'number') {
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    return null;
  }

  private async pageAll<T>(fn: (page: number) => Promise<T[]>): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= 200; page++) {
      const items = await fn(page);
      if (!Array.isArray(items) || items.length === 0) break;
      out.push(...items);
      if (items.length < 100) break;
    }
    return out;
  }

  private async buildXeroClient(conn: any): Promise<XeroClient> {
    const access = await this.tokens.ensureXeroAccessToken(conn);
    const latest =
      (conn?.clientId &&
        (await this.repo.findConnectionByClientProvider(
          conn.clientId,
          IntegrationProvider.XERO,
        ))) ||
      conn;
    const encryptionKey = this.getEncryptionKey();
    const refreshPlain = latest?.refreshTokenEnc
      ? decryptIntegrationSecret(latest.refreshTokenEnc, encryptionKey)
      : undefined;
    const expiresIn = latest?.tokenExpiresAt
      ? Math.max(0, Math.floor((latest.tokenExpiresAt.getTime() - Date.now()) / 1000))
      : 1800;
    const xero = await this.xeroOAuth.buildClient(access, refreshPlain, expiresIn);
    await xero.updateTenants();
    return xero;
  }

  /** Keep syncedExternalRecord in sync when cached-records pulls fresh data from Xero. */
  private async mirrorSnapshotToSynced(
    clientId: string,
    tenantId: string,
    resource: 'Contacts' | 'Invoices' | 'Accounts' | 'TaxRates' | 'Items',
  ): Promise<void> {
    const payloads = await this.snapshot.readItems(
      clientId,
      tenantId,
      resource as XeroListResource,
    );
    if (!Array.isArray(payloads) || payloads.length === 0) return;
    const BATCH = 100;
    for (let i = 0; i < payloads.length; i += BATCH) {
      const slice = payloads
        .slice(i, i + BATCH)
        .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object');
      if (slice.length > 0) {
        await this.xeroRepo.upsertSyncedResourcePage(clientId, resource, slice);
      }
    }
  }

  private async refreshPrimaryTenantCache(params: {
    clientId: string;
    tenantId: string;
    conn: any;
    resourceType: string;
    force: boolean;
  }) {
    const { clientId, tenantId, conn, resourceType, force } = params;
    if (!conn || conn.status === 'needs_reauth' || conn.status === 'disconnected') return;

    const rt = resourceType.trim();
    if (
      rt !== 'Contacts' &&
      rt !== 'Invoices' &&
      rt !== 'Accounts' &&
      rt !== 'TaxRates' &&
      rt !== 'Items'
    ) {
      return;
    }

    const xero = await this.buildXeroClient(conn);

    if (rt === 'Contacts') {
      await this.snapshot.fetchList({
        clientId,
        tenantId,
        resource: 'Contacts',
        force,
        extract: (c) => ({
          externalId: String(c?.ContactID ?? c?.contactID ?? ''),
          updatedDateUTC: this.toDateValue(c?.UpdatedDateUTC ?? c?.updatedDateUTC),
          recordDate: this.toDateValue(c?.UpdatedDateUTC ?? c?.updatedDateUTC),
          status: String(c?.ContactStatus ?? c?.contactStatus ?? '') || null,
        }),
        fetcher: (ifModifiedSince) =>
          this.pageAll<any>(async (page) => {
            const r = await xero.accountingApi.getContacts(
              tenantId,
              ifModifiedSince,
              undefined,
              'UpdatedDateUTC ASC',
              undefined,
              page,
              undefined,
              undefined,
              undefined,
              100,
            );
            return ((r as any)?.body?.contacts ?? []) as any[];
          }),
      });
      await this.mirrorSnapshotToSynced(clientId, tenantId, 'Contacts');
      return;
    }

    if (rt === 'Invoices') {
      await this.snapshot.fetchList({
        clientId,
        tenantId,
        resource: 'Invoices',
        force,
        extract: (inv) => ({
          externalId: String(inv?.InvoiceID ?? inv?.invoiceID ?? ''),
          updatedDateUTC: this.toDateValue(inv?.UpdatedDateUTC ?? inv?.updatedDateUTC),
          recordDate: this.toDateValue(inv?.Date ?? inv?.date),
          status: String(inv?.Status ?? inv?.status ?? '') || null,
        }),
        fetcher: (ifModifiedSince) =>
          this.pageAll<any>(async (page) => {
            const r = await xero.accountingApi.getInvoices(
              tenantId,
              ifModifiedSince,
              undefined,
              'UpdatedDateUTC ASC',
              undefined,
              undefined,
              undefined,
              undefined,
              page,
            );
            return ((r as any)?.body?.invoices ?? []) as any[];
          }),
      });
      await this.mirrorSnapshotToSynced(clientId, tenantId, 'Invoices');
      return;
    }

    if (rt === 'TaxRates') {
      await this.snapshot.fetchList({
        clientId,
        tenantId,
        resource: 'TaxRates',
        force,
        extract: (t) => ({
          externalId: String(t?.TaxType ?? t?.taxType ?? t?.Name ?? t?.name ?? ''),
          updatedDateUTC: this.toDateValue(t?.UpdatedDateUTC ?? t?.updatedDateUTC),
          recordDate: this.toDateValue(t?.UpdatedDateUTC ?? t?.updatedDateUTC),
          status: String(t?.Status ?? t?.status ?? '') || null,
        }),
        fetcher: async () => {
          const r = await xero.accountingApi.getTaxRates(tenantId);
          return ((r as any)?.body?.taxRates ?? []) as Record<string, unknown>[];
        },
      });
      await this.mirrorSnapshotToSynced(clientId, tenantId, 'TaxRates');
      return;
    }

    if (rt === 'Items') {
      await this.snapshot.fetchList({
        clientId,
        tenantId,
        resource: 'Items',
        force,
        extract: (item) => ({
          externalId: String(item?.ItemID ?? item?.itemID ?? item?.Code ?? item?.code ?? ''),
          updatedDateUTC: this.toDateValue(item?.UpdatedDateUTC ?? item?.updatedDateUTC),
          recordDate: this.toDateValue(item?.UpdatedDateUTC ?? item?.updatedDateUTC),
          status: null,
        }),
        fetcher: async (ifModifiedSince) => {
          const r = await xero.accountingApi.getItems(tenantId, ifModifiedSince);
          return ((r as any)?.body?.items ?? []) as Record<string, unknown>[];
        },
      });
      await this.mirrorSnapshotToSynced(clientId, tenantId, 'Items');
      return;
    }

    await this.snapshot.fetchList({
      clientId,
      tenantId,
      resource: 'Accounts',
      force,
      extract: (a) => ({
        externalId: String(a?.AccountID ?? a?.accountID ?? ''),
        updatedDateUTC: this.toDateValue(a?.UpdatedDateUTC ?? a?.updatedDateUTC),
        recordDate: this.toDateValue(a?.UpdatedDateUTC ?? a?.updatedDateUTC),
        status: String(a?.Status ?? a?.status ?? '') || null,
      }),
      fetcher: async (ifModifiedSince) => {
        const r = await xero.accountingApi.getAccounts(tenantId, ifModifiedSince);
        return (r as any)?.body?.accounts ?? [];
      },
    });
    await this.mirrorSnapshotToSynced(clientId, tenantId, 'Accounts');
  }

  async getCachedRecordsPageForPrimaryTenant(
    actor: AuthenticatedUser,
    params: {
      resourceType: string;
      page?: number;
      pageSize?: number;
      q?: string;
      sortBy?: 'updatedAt' | 'label' | 'status' | 'amount';
      sortDir?: 'asc' | 'desc';
      tenantId?: string;
      force?: boolean;
    },
  ) {
    const clientId = this.requireOwner(actor);

    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      IntegrationProvider.XERO,
    );

    if (!conn?.externalOrgId) {
      throw new BadRequestException('Xero is not connected');
    }

    const tenantId = params.tenantId ?? conn.externalOrgId;
    const resourceType = params.resourceType.trim();
    const force = params.force === true;

    const activeNonIgnoredIds =
      await this.companyRepo.findActiveNonIgnoredTenantIds(clientId);

    if (!activeNonIgnoredIds.includes(tenantId)) {
      return {
        items: [],
        total: 0,
        page: 1,
        pageSize: params.pageSize ?? 50,
      };
    }

    try {
      await this.refreshPrimaryTenantCache({
        clientId,
        tenantId,
        conn,
        resourceType,
        force,
      });
    } catch (err) {
      this.logger.warn({
        msg: 'xero_cached_records_refresh_failed',
        clientId,
        tenantId,
        resourceType,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 50));
    const sortBy = params.sortBy ?? 'updatedAt';
    const sortDir = params.sortDir ?? 'desc';
    const q = params.q?.trim().toLowerCase() ?? '';

    const MAX_ROWS = 5000;

    const rows = await (this.prisma as any).syncedExternalRecord.findMany({
      where: {
        clientId,
        provider: IntegrationProvider.XERO,
        resourceType,
      },
      take: MAX_ROWS,
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        externalId: true,
        payload: true,
        syncedAt: true,
        updatedAt: true,
      },
    });

    const mapped = rows.map((row) => {
      const detail = buildIntegrationRecordDetail(
        IntegrationProvider.XERO,
        resourceType,
        row.externalId,
        row.payload,
      );

      return {
        id: row.id,
        externalId: row.externalId,
        payload: row.payload,
        syncedAt: row.syncedAt,
        updatedAt: row.updatedAt,
        summary: mapSyncedPayloadToListSummary(
          IntegrationProvider.XERO,
          resourceType,
          row.externalId,
          row.payload,
        ),
        detail: integrationDetailToDto(detail),
      };
    });

    const filtered = q
      ? mapped.filter((row) => {
        const hay = [
          row.summary.label,
          row.summary.sublabel,
          row.summary.status,
          row.externalId,
          row.detail?.xeroContact?.name,
          row.detail?.xeroContact?.email,
          row.detail?.xeroInvoice?.invoiceNumber,
          row.detail?.xeroInvoice?.contact?.name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        return hay.includes(q);
      })
      : mapped;

    filtered.sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1;

      if (sortBy === 'label') {
        return (
          (a.summary.label ?? '').localeCompare(
            b.summary.label ?? '',
            undefined,
            { sensitivity: 'base' },
          ) * dir
        );
      }

      if (sortBy === 'status') {
        return (
          (a.summary.status ?? '').localeCompare(
            b.summary.status ?? '',
            undefined,
            { sensitivity: 'base' },
          ) * dir
        );
      }

      if (sortBy === 'amount') {
        const av = a.summary.amount ?? 0;
        const bv = b.summary.amount ?? 0;
        return (av - bv) * dir;
      }

      return (a.updatedAt.getTime() - b.updatedAt.getTime()) * dir;
    });

    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);

    return {
      items,
      total,
      page,
      pageSize,
    };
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

    const settings = parseXeroAccountingSettings(conn.metadata);
    const defaultAccount = settings.revenueAccountCode;
    if (!defaultAccount) {
      throw new BadRequestException(
        'Configure a default revenue account in Marketplace → Xero → Settings before creating invoices.',
      );
    }

    const lines =
      dto.lineItems && dto.lineItems.length > 0
        ? dto.lineItems
        : dto.amount != null && dto.description?.trim()
          ? [
            {
              description: dto.description.trim(),
              quantity: 1,
              unitAmount: Number(dto.amount),
            },
          ]
          : null;
    if (!lines?.length) {
      throw new BadRequestException('At least one line item is required.');
    }

    const date = dto.date
      ? new Date(dto.date).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    const dueDate = dto.dueDate ? new Date(dto.dueDate).toISOString().slice(0, 10) : undefined;
    const invoiceStatus = dto.status ?? 'DRAFT';

    const baseCurrency = parseXeroBaseCurrency(conn.metadata);

    const createResp = (await xero.accountingApi.createInvoices(tenantId, {
      invoices: [
        {
          type: 'ACCREC',
          status: invoiceStatus,
          date,
          dueDate,
          reference: dto.reference?.trim() || undefined,
          contact: { contactID: dto.contactId.trim() },
          ...(baseCurrency ? { currencyCode: baseCurrency } : {}),
          lineItems: lines.map((li) => ({
            description: li.description.trim(),
            quantity: Number(li.quantity),
            unitAmount: Number(li.unitAmount),
            accountCode: li.accountCode?.trim() || defaultAccount,
            ...(li.taxType?.trim()
              ? { taxType: li.taxType.trim() }
              : settings.defaultSalesTaxType
                ? { taxType: settings.defaultSalesTaxType }
                : {}),
            ...(li.itemCode?.trim() ? { itemCode: li.itemCode.trim() } : {}),
          })),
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

    const createdRecord = created as Record<string, unknown>;
    await this.xeroRepo.upsertSyncedResourcePage(clientId, 'Invoices', [createdRecord]);
    try {
      await this.snapshot.upsertWebhookResource(clientId, tenantId, 'Invoices', createdRecord);
    } catch {
      /* cache update is best-effort */
    }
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

  // ─── Items (inventory) ────────────────────────────────────────────────────

  async createInventoryItem(actor: AuthenticatedUser, dto: CreateXeroItemDto) {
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
    const xero = await this.xeroOAuth.buildClient(access, undefined, expiresIn);

    const settings = parseXeroAccountingSettings(conn.metadata);
    const isSold = dto.isSold !== false;
    const isPurchased = dto.isPurchased === true;

    if (isSold && !settings.revenueAccountCode) {
      throw new BadRequestException(
        'Configure a default sales account in Xero Settings before creating sold items.',
      );
    }
    if (isPurchased && !settings.expenseAccountCode) {
      throw new BadRequestException(
        'Configure a default purchase account in Xero Settings before creating purchased items.',
      );
    }

    const itemBody: Record<string, unknown> = {
      code: dto.code.trim(),
      name: dto.name.trim(),
      description: dto.description?.trim() || undefined,
      isSold,
      isPurchased,
    };

    if (isSold && dto.salesUnitPrice != null) {
      itemBody.salesDetails = {
        unitPrice: Number(dto.salesUnitPrice),
        accountCode: settings.revenueAccountCode,
        ...(settings.defaultSalesTaxType ? { taxType: settings.defaultSalesTaxType } : {}),
      };
    }

    if (isPurchased && dto.purchaseUnitPrice != null) {
      itemBody.purchaseDetails = {
        unitPrice: Number(dto.purchaseUnitPrice),
        accountCode: settings.expenseAccountCode,
        ...(settings.defaultPurchaseTaxType ? { taxType: settings.defaultPurchaseTaxType } : {}),
      };
    }

    const createResp = (await xero.accountingApi.createItems(tenantId, {
      items: [itemBody as any],
    } as any)) as any;

    const created =
      createResp?.body?.items?.[0] ??
      createResp?.body?.Items?.[0] ??
      null;
    if (!created) {
      throw new BadRequestException('Xero did not return created item details.');
    }

    const createdRecord = created as Record<string, unknown>;
    await this.xeroRepo.upsertSyncedResourcePage(clientId, 'Items', [createdRecord]);
    try {
      await this.snapshot.upsertWebhookResource(clientId, tenantId, 'Items', createdRecord);
    } catch {
      /* best-effort */
    }
    await this.repo.updateManyLastSync(clientId, IntegrationProvider.XERO, {
      lastSyncAt: new Date(),
      lastSyncError: null,
    });

    const code =
      (created as { code?: string; Code?: string }).code ??
      (created as { Code?: string }).Code ??
      dto.code.trim();

    return {
      created: true as const,
      itemId: (created as { itemID?: string; ItemID?: string }).itemID ??
        (created as { ItemID?: string }).ItemID ??
        null,
      code,
      name: (created as { name?: string; Name?: string }).name ?? dto.name.trim(),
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
