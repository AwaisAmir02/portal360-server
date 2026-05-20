import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { encryptIntegrationSecret } from '../../../common/crypto/integration-token.crypto';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { IntegrationOAuthStateService } from '../integration-oauth-state.service';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationsRepository } from '../integrations.repository';
import { isRecord } from '../mapping/json-guards';
import { QuickbooksOAuthService } from './quickbooks-oauth.service';
import { QuickbooksRepository } from './quickbooks.repository';
import { QuickbooksCompanyRepository } from './quickbooks-company.repository';
import { QuickbooksSyncService } from './quickbooks-sync.service';
import type { CreateQuickbooksInvoiceDto } from './dto/quickbooks-invoice.dto';

const QB_MINOR_VERSION = 73;

@Injectable()
export class QuickbooksIntegrationService {
  private readonly logger = new Logger(QuickbooksIntegrationService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly config: ConfigService,
    private readonly qbOAuth: QuickbooksOAuthService,
    private readonly oauthState: IntegrationOAuthStateService,
    private readonly tokens: IntegrationTokenService,
    private readonly qbRepo: QuickbooksRepository,
    private readonly companyRepo: QuickbooksCompanyRepository,
    private readonly qbSync: QuickbooksSyncService,
  ) {}

  private requireOwner(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client owner context required');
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

  private getApiBaseUrl(useSandbox: boolean): string {
    return useSandbox
      ? 'https://sandbox-quickbooks.api.intuit.com'
      : 'https://quickbooks.api.intuit.com';
  }

  private resolveUseSandbox(): boolean {
    return this.config.get<boolean>('integrations.quickbooks.useSandbox') !== false;
  }

  // ─── OAuth ─────────────────────────────────────────────────────────────────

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

  async completeOAuth(code: string, state: string, realmId: string | undefined) {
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
    const tokensData = await this.qbOAuth.exchangeCodeForTokens(code);
    const expiresAt = new Date(Date.now() + (tokensData.expires_in ?? 3600) * 1000);
    const accessEnc = encryptIntegrationSecret(tokensData.access_token, encryptionKey);
    const refreshEnc = tokensData.refresh_token
      ? encryptIntegrationSecret(tokensData.refresh_token, encryptionKey)
      : null;
    const useSandbox = this.resolveUseSandbox();

    await this.repo.upsertConnection({
      where: {
        clientId_provider: { clientId: payload.clientId, provider: 'QUICKBOOKS' },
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

    // Upsert company file entry
    const newIds = await this.companyRepo.upsertCompany({
      clientId: payload.clientId,
      userId: payload.userId,
      realmId: trimmedRealm,
    });

    this.logger.log({ msg: 'quickbooks_connected', clientId: payload.clientId, realmId: trimmedRealm });

    // Background full sync after initial connection
    if (newIds.length > 0) {
      void this.qbSync.syncFull(payload.clientId).catch((err: unknown) => {
        this.logger.warn({
          msg: 'quickbooks_initial_sync_failed',
          clientId: payload.clientId,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }

    return {
      provider: 'QUICKBOOKS' as const,
      realmId: trimmedRealm,
      totalCompanies: (await this.companyRepo.findAllForClient(payload.clientId)).length,
    };
  }

  // ─── Connection ────────────────────────────────────────────────────────────

  async disconnect(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    await this.repo.deleteConnections(clientId, 'QUICKBOOKS');
    await this.companyRepo.deactivateAll(clientId);
    this.logger.log({ msg: 'quickbooks_disconnected', clientId });
    return { disconnected: true };
  }

  async getConnectionStatus(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.qbRepo.findConnection(clientId);

    if (!conn) {
      return {
        connected: false,
        connectionHealth: 'not_connected' as const,
        reconnectRequired: false,
        tokenFreshnessWindowMinutes: null,
        realmId: null,
        companyName: null,
        totalCompanies: 0,
      };
    }

    const meta = (conn.metadata ?? {}) as Record<string, unknown>;
    const expiresAt = conn.tokenExpiresAt?.getTime() ?? 0;
    const remainingMs = Math.max(0, expiresAt - Date.now());
    const tokenFreshnessWindowMinutes = Math.floor(remainingMs / 60000);
    const reconnectRequired =
      conn.status === 'needs_reauth' ||
      (Boolean(conn.lastSyncError) &&
        /refresh token|invalid_grant|reconnect/i.test(conn.lastSyncError ?? ''));
    const connectionHealth = reconnectRequired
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
      realmId: conn.externalOrgId,
      companyName: (meta.companyName as string | undefined) ?? conn.externalOrgName ?? null,
      totalCompanies: companies.length,
      lastSyncAt: conn.lastSyncAt,
      lastSyncError: conn.lastSyncError,
    };
  }

  // ─── Sync ──────────────────────────────────────────────────────────────────

  async triggerSyncAll(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    void this.qbSync.syncFull(clientId).catch((err: unknown) => {
      this.logger.warn({
        msg: 'quickbooks_manual_sync_failed',
        clientId,
        error: err instanceof Error ? err.message : String(err),
      });
    });
    return { queued: true };
  }

  async retrySyncAll(actor: AuthenticatedUser) {
    return this.triggerSyncAll(actor);
  }

  // ─── Company / Tenants ─────────────────────────────────────────────────────

  async listCompaniesWithStats(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.ensureSinglePrimary(clientId);
    return this.companyRepo.findAllWithStats(clientId);
  }

  async listCompanies(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.ensureSinglePrimary(clientId);
    return this.companyRepo.findAll(clientId);
  }

  async disconnectCompany(actor: AuthenticatedUser, realmId: string) {
    const clientId = this.requireOwner(actor);

    await this.companyRepo.setIgnored(clientId, realmId, true);
    await this.companyRepo.ensureSinglePrimary(clientId);

    const remaining = await this.companyRepo.findAllForClient(clientId);
    if (remaining.length === 0) {
      await this.disconnect(actor);
      return { disconnected: true, realmId, fullDisconnect: true };
    }
    return { disconnected: true, realmId, remainingCompanies: remaining.length };
  }

  async setPrimaryCompany(actor: AuthenticatedUser, realmId: string) {
    const clientId = this.requireOwner(actor);
    const updated = await this.companyRepo.setPrimary(clientId, realmId);
    if (updated) {
      await this.repo.updateConnectionExternalOrg(clientId, 'QUICKBOOKS', {
        externalOrgId: updated.realmId,
        externalOrgName: updated.companyName ?? 'Unknown',
      });
      void this.qbSync.syncFull(clientId).catch(() => undefined);
    }
    return { updated: Boolean(updated) };
  }

  async setCompanyIgnored(actor: AuthenticatedUser, realmId: string, ignored: boolean) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.setIgnored(clientId, realmId, ignored);
    return { updated: true };
  }

  // ─── Company Info ──────────────────────────────────────────────────────────

  async getCompanyInfo(clientId: string) {
    const [records] = await this.repo.findSyncedRecordsPage(
      clientId,
      'QUICKBOOKS',
      'CompanyInfo',
      0,
      1,
    );
    return records[0]?.payload ?? null;
  }

  // ─── Contacts (Customers) ──────────────────────────────────────────────────

  async getContacts(
    clientId: string,
    opts: { search?: string; page?: number; limit?: number },
  ) {
    const { search, page = 1, limit = 50 } = opts;
    const skip = (page - 1) * limit;
    const [records, total] = await this.repo.findSyncedRecordsPage(
      clientId,
      'QUICKBOOKS',
      'Customer',
      skip,
      limit,
    );
    let data = records.map((r) => r.payload as Record<string, unknown>);
    if (search) {
      const q = search.toLowerCase();
      data = data.filter((c) => {
        const name = String(c.DisplayName ?? c.FullyQualifiedName ?? '').toLowerCase();
        const email = String(
          (c.PrimaryEmailAddr as Record<string, unknown> | undefined)?.Address ?? '',
        ).toLowerCase();
        return name.includes(q) || email.includes(q);
      });
    }
    return { data, total, page, limit };
  }

  async getContactSuggestions(clientId: string, query: string) {
    const all = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Customer');
    const q = query.toLowerCase();
    return (all as Array<{ payload: unknown }>)
      .map((r) => r.payload as Record<string, unknown>)
      .filter((c) => {
        const name = String(c.DisplayName ?? c.FullyQualifiedName ?? '').toLowerCase();
        const email = String(
          (c.PrimaryEmailAddr as Record<string, unknown> | undefined)?.Address ?? '',
        ).toLowerCase();
        return name.includes(q) || email.includes(q);
      })
      .slice(0, 20);
  }

  // ─── Invoices ──────────────────────────────────────────────────────────────

  async getInvoices(
    clientId: string,
    opts: { search?: string; page?: number; limit?: number },
  ) {
    const { search, page = 1, limit = 50 } = opts;
    const skip = (page - 1) * limit;
    const [records, total] = await this.repo.findSyncedRecordsPage(
      clientId,
      'QUICKBOOKS',
      'Invoice',
      skip,
      limit,
    );
    let data = records.map((r) => r.payload as Record<string, unknown>);
    if (search) {
      const q = search.toLowerCase();
      data = data.filter((inv) => {
        const docNum = String(inv.DocNumber ?? '').toLowerCase();
        const customerName = String(
          (inv.CustomerRef as Record<string, unknown> | undefined)?.name ?? '',
        ).toLowerCase();
        return docNum.includes(q) || customerName.includes(q);
      });
    }
    return { data, total, page, limit };
  }

  // ─── Vendors ───────────────────────────────────────────────────────────────

  async getVendors(
    clientId: string,
    opts: { search?: string; page?: number; limit?: number },
  ) {
    const { search, page = 1, limit = 50 } = opts;
    const skip = (page - 1) * limit;
    const [records, total] = await this.repo.findSyncedRecordsPage(
      clientId,
      'QUICKBOOKS',
      'Vendor',
      skip,
      limit,
    );
    let data = records.map((r) => r.payload as Record<string, unknown>);
    if (search) {
      const q = search.toLowerCase();
      data = data.filter((v) =>
        String(v.DisplayName ?? v.CompanyName ?? '').toLowerCase().includes(q),
      );
    }
    return { data, total, page, limit };
  }

  // ─── Accounts ──────────────────────────────────────────────────────────────

  async getAccounts(
    clientId: string,
    opts: { type?: string; search?: string; page?: number; limit?: number },
  ) {
    const { type, search, page = 1, limit = 50 } = opts;
    const skip = (page - 1) * limit;
    const [records, total] = await this.repo.findSyncedRecordsPage(
      clientId,
      'QUICKBOOKS',
      'Account',
      skip,
      limit,
    );
    let data = records.map((r) => r.payload as Record<string, unknown>);
    if (type) {
      const t = type.toUpperCase();
      data = data.filter((a) => String(a.AccountType ?? a.Classification ?? '').toUpperCase() === t);
    }
    if (search) {
      const q = search.toLowerCase();
      data = data.filter((a) =>
        String(a.Name ?? a.FullyQualifiedName ?? '').toLowerCase().includes(q),
      );
    }
    return { data, total, page, limit };
  }

  async getAccountSummary(clientId: string) {
    const all = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Account');
    const typeCounts: Record<string, number> = {};
    for (const r of all) {
      const p = r.payload as Record<string, unknown>;
      const t = String(p.AccountType ?? 'Unknown');
      typeCounts[t] = (typeCounts[t] ?? 0) + 1;
    }
    return { total: all.length, byType: typeCounts };
  }

  // ─── Generic Record Lookup ─────────────────────────────────────────────────

  async findSyncedRecord(clientId: string, resourceType: string, externalId: string) {
    const all = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', resourceType);
    return (all as Array<{ externalId: string; payload: unknown }>).find(
      (r) => r.externalId === externalId,
    )?.payload ?? null;
  }

  // ─── Onboarding ────────────────────────────────────────────────────────────

  async getOnboardingStatus(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.qbRepo.findConnection(clientId);
    if (!conn) {
      return {
        currentStep: 0,
        isSkipped: false,
        completedSteps: [] as string[],
        status: 'none',
        lastUpdated: null,
      };
    }
    const meta = (conn.metadata ?? {}) as Record<string, unknown>;
    const onboarding = (meta.quickbooksOnboarding ?? {}) as Record<string, unknown>;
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
    const updated = { ...existing, ...dto, lastUpdated: new Date().toISOString() };
    await this.repo.patchConnectionMetadata(clientId, 'QUICKBOOKS', {
      quickbooksOnboarding: updated,
    });
    return updated;
  }

  // ─── Accounting settings ───────────────────────────────────────────────────

  async getAccountingSettings(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.qbRepo.findConnection(clientId);
    if (!conn) return { connected: false as const, settings: {} };
    const meta = (conn.metadata ?? {}) as Record<string, unknown>;
    return {
      connected: true as const,
      settings: {
        defaultIncomeAccountId: (meta.defaultIncomeAccountId as string) ?? null,
        defaultExpenseAccountId: (meta.defaultExpenseAccountId as string) ?? null,
        defaultTaxCodeRef: (meta.defaultTaxCodeRef as string) ?? null,
      },
    };
  }

  async updateAccountingSettings(
    actor: AuthenticatedUser,
    dto: {
      defaultIncomeAccountId?: string;
      defaultExpenseAccountId?: string;
      defaultTaxCodeRef?: string;
    },
  ) {
    const clientId = this.requireOwner(actor);
    const conn = await this.qbRepo.findConnection(clientId);
    if (!conn) throw new BadRequestException('QuickBooks is not connected for this workspace.');
    await this.repo.patchConnectionMetadata(clientId, 'QUICKBOOKS', dto);
    return { settings: dto };
  }

  // ─── Invoice Creation ──────────────────────────────────────────────────────

  async createInvoice(actor: AuthenticatedUser, dto: CreateQuickbooksInvoiceDto) {
    const clientId = this.requireOwner(actor);
    const conn = await this.qbRepo.findConnection(clientId);
    if (!conn?.externalOrgId) {
      throw new BadRequestException('QuickBooks is not connected for this workspace.');
    }
    const realmId = conn.externalOrgId;
    const access = await this.tokens.ensureQuickbooksAccessToken(conn);
    const meta = (conn.metadata ?? {}) as Record<string, unknown>;
    const useSandbox =
      typeof meta.useSandbox === 'boolean' ? meta.useSandbox : this.resolveUseSandbox();
    const base = this.getApiBaseUrl(useSandbox);

    const invoicePayload = {
      Line: dto.lineItems.map((item) => ({
        Description: item.description,
        Amount: item.unitAmount * item.quantity,
        DetailType: 'SalesItemLineDetail',
        SalesItemLineDetail: {
          ItemRef: { value: item.itemRef ?? '1' },
          Qty: item.quantity,
          UnitPrice: item.unitAmount,
          TaxCodeRef: { value: item.taxCodeRef ?? 'TAX' },
        },
      })),
      CustomerRef: { value: dto.customer.externalId },
      DocNumber: dto.invoiceNumber,
      TxnDate: dto.invoiceDate,
      DueDate: dto.dueDate,
      PrivateNote: dto.description ?? '',
    };

    const url = `${base}/v3/company/${realmId}/invoice?minorversion=${QB_MINOR_VERSION}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${access}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(invoicePayload),
    });

    const json = (await res.json()) as Record<string, unknown>;

    if (!res.ok) {
      const fault = (json.Fault as Record<string, unknown> | undefined);
      const detail =
        Array.isArray(fault?.Error) && isRecord((fault!.Error as unknown[])[0])
          ? String((fault!.Error[0] as Record<string, unknown>).Detail ?? 'Unknown error')
          : `QuickBooks invoice creation failed (${res.status})`;
      throw new BadRequestException(detail);
    }

    const created = (json.Invoice ?? json.invoice) as Record<string, unknown> | undefined;
    if (!created) throw new BadRequestException('QuickBooks did not return invoice details.');

    const invoiceId = String(created.Id ?? '');
    if (invoiceId) {
      await this.repo.upsertSyncedRows(clientId, 'QUICKBOOKS', 'Invoice', [
        { externalId: invoiceId, payload: created as Prisma.InputJsonValue },
      ]);
    }

    await this.repo.updateManyLastSync(clientId, 'QUICKBOOKS', { lastSyncAt: new Date() });

    return {
      created: true as const,
      invoiceId: created.Id ?? null,
      docNumber: created.DocNumber ?? null,
    };
  }

  // ─── Unmapped companies ────────────────────────────────────────────────────

  async getUnmappedCompanies(clientId: string) {
    const all = await this.repo.findSyncedRecordsAll(clientId, 'QUICKBOOKS', 'Customer');
    return all.map((r) => {
      const p = (r.payload ?? {}) as Record<string, unknown>;
      return {
        externalId: r.externalId,
        displayName: p.DisplayName ?? null,
        companyName: p.CompanyName ?? null,
        email: (p.PrimaryEmailAddr as Record<string, unknown> | undefined)?.Address ?? null,
        syncedAt: r.syncedAt,
      };
    });
  }
}
