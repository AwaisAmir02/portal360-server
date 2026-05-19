import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { ExternalMappingStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import {
  decryptIntegrationSecret,
  encryptIntegrationSecret,
} from '../../../common/crypto/integration-token.crypto';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { QUEUE_INTEGRATION_SYNC } from '../../../queue/queue.constants';
import type { IntegrationSyncJobData } from '../../../queue/processors/integration-sync.processor';
import { IntegrationOAuthStateService } from '../integration-oauth-state.service';
import { IntegrationSyncOrchestratorService } from '../integration-sync-orchestrator.service';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationsRepository } from '../integrations.repository';
import type { MyobCompanyFile } from './myob-oauth.service';
import { MyobOAuthService } from './myob-oauth.service';
import { MyobRepository } from './myob.repository';
import { MyobCompanyRepository } from './myob-company.repository';
import type { MyobSelectCompanyDto } from './dto/myob-select-company.dto';
import type { MyobUpdateOnboardingDto } from './dto/myob-onboarding.dto';
import type {
  MyobCreateContactDto,
  MyobCreateOrgsDto,
  MyobMapContactDto,
} from './dto/myob-contact-action.dto';
import type { MyobIgnoreTenantDto, MyobRestoreTenantDto } from './dto/myob-ignore-tenant.dto';

const MYOB_API_BASE = 'https://api.myob.com/accountright';

type MyobMetadata = {
  companyFileUri?: string;
  companyFileId?: string;
  companyFileName?: string;
  onboarding?: {
    currentStep: number;
    completedSteps: number[];
    lastUpdated: string;
  };
};

@Injectable()
export class MyobIntegrationService {
  private readonly logger = new Logger(MyobIntegrationService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly myobRepo: MyobRepository,
    private readonly companyRepo: MyobCompanyRepository,
    private readonly config: ConfigService,
    private readonly myobOAuth: MyobOAuthService,
    private readonly oauthState: IntegrationOAuthStateService,
    private readonly tokens: IntegrationTokenService,
    private readonly syncOrchestrator: IntegrationSyncOrchestratorService,
    @Optional()
    @InjectQueue(QUEUE_INTEGRATION_SYNC)
    private readonly syncQueue?: Queue<IntegrationSyncJobData>,
  ) {}

  // ─── Helpers ──────────────────────────────────────────────────────────────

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

  private async requireConnection(clientId: string) {
    const conn = await this.myobRepo.findConnection(clientId);
    if (!conn) throw new NotFoundException('No MYOB connection found. Please connect MYOB first.');
    return conn;
  }

  /** Call a MYOB API endpoint using the connection's current (auto-refreshed) token. */
  private async myobGet<T = Record<string, unknown>>(
    conn: Awaited<ReturnType<typeof this.requireConnection>>,
    path: string,
  ): Promise<T> {
    const access = await this.tokens.ensureMyobAccessToken(conn);
    const headers = this.myobOAuth.apiHeaders(access);
    const res = await fetch(path, { headers });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`MYOB API error ${res.status}: ${body.slice(0, 200)}`);
    }
    const text = await res.text();
    try {
      return JSON.parse(text) as T;
    } catch (err) {
      throw new Error(`MYOB API returned invalid JSON: ${text.slice(0, 200)}`);
    }
  }

  private metaOf(conn: { metadata: unknown }): MyobMetadata {
    return (conn.metadata ?? {}) as MyobMetadata;
  }

  // ─── 1. OAuth Flow ────────────────────────────────────────────────────────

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

  /**
   * Complete OAuth flow after MYOB redirects with code + state.
   * Supports modern MYOB Business accounts (businessId query param) which
   * do not list company files via the discovery endpoint.
   */
  async completeOAuth(code: string, state: string, businessId?: string) {
    const payload = await this.oauthState.consumeState(state);
    if (!payload || payload.provider !== 'MYOB') {
      throw new BadRequestException('Invalid or expired OAuth state');
    }

    const encryptionKey = this.getEncryptionKey();
    const tokens = await this.myobOAuth.exchangeCodeForTokens(code);

    // --- Company file discovery ---
    let files: MyobCompanyFile[] = [];
    try {
      files = await this.myobOAuth.fetchCompanyFiles(tokens.access_token);
    } catch {
      // Modern MYOB Business keys do not support the listing endpoint
    }

    let companyFileId: string | null = null;
    let companyFileName: string | null = null;
    let companyFileUri: string | null = null;

    const matched = businessId
      ? files.find((f) => f.Id === businessId)
      : files[0] ?? null;

    if (matched) {
      companyFileId = matched.Id;
      companyFileName = matched.Name;
      companyFileUri = matched.Uri;
    } else if (businessId) {
      // Modern MYOB Business: construct the URI from the businessId
      companyFileId = businessId;
      companyFileName = businessId;
      companyFileUri = `${MYOB_API_BASE}/${businessId}`;

      // Attempt to resolve the official company name from the /Company endpoint
      try {
        const companyRes = await fetch(`${companyFileUri}/Company`, {
          headers: this.myobOAuth.apiHeaders(tokens.access_token),
        });
        if (companyRes.ok) {
          const data = (await companyRes.json()) as Record<string, unknown>;
          if (typeof data['CompanyName'] === 'string') {
            companyFileName = data['CompanyName'];
          }
        }
      } catch {
        // Non-fatal: keep businessId as the name
      }

      // Ensure the constructed file is in the list returned to the frontend
      files = [{ Id: companyFileId, Name: companyFileName, Uri: companyFileUri }];
    }

    if (!companyFileUri) {
      throw new BadRequestException(
        'No MYOB company files found and no businessId provided. ' +
          'Please reconnect MYOB or ensure your account has a company file.',
      );
    }

    const expiresAt = new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000);
    const accessEnc = encryptIntegrationSecret(tokens.access_token, encryptionKey);
    const refreshEnc = tokens.refresh_token
      ? encryptIntegrationSecret(tokens.refresh_token, encryptionKey)
      : null;

    const metadata: MyobMetadata = {
      companyFileId: companyFileId ?? undefined,
      companyFileName: companyFileName ?? undefined,
      companyFileUri: companyFileUri ?? undefined,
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
        externalOrgId: companyFileId ?? businessId ?? null,
        externalOrgName: companyFileName,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        metadata,
      },
      update: {
        connectedByUserId: payload.userId,
        status: 'connected',
        externalOrgId: companyFileId ?? businessId ?? null,
        externalOrgName: companyFileName,
        accessTokenEnc: accessEnc,
        refreshTokenEnc: refreshEnc,
        tokenExpiresAt: expiresAt,
        metadata,
        lastSyncError: null,
      },
    });

    // Persist company file to multi-company table (mirrors Xero's XeroCompanyConnection)
    if (companyFileId) {
      await this.companyRepo.upsertCompany({
        clientId: payload.clientId,
        userId: payload.userId,
        companyFileId,
        companyFileName,
        companyFileUri,
      });
    }

    this.logger.log({
      msg: 'myob_connected',
      clientId: payload.clientId,
      companyFileId,
    });

    const totalCompanies = (await this.companyRepo.findAllForClient(payload.clientId)).length;

    return {
      provider: 'MYOB' as const,
      companyFileName: companyFileName ?? companyFileId,
      companyFiles: files,
      totalCompanies,
    };
  }

  // ─── 2. Connection Status ─────────────────────────────────────────────────

  async getConnectionStatus(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.myobRepo.findConnection(clientId);
    if (!conn) return { connected: false };

    const meta = this.metaOf(conn);
    return {
      connected: conn.status === 'connected',
      status: conn.status,
      companyFileId: meta.companyFileId ?? conn.externalOrgId,
      companyFileName: meta.companyFileName ?? conn.externalOrgName,
      companyFileUri: meta.companyFileUri,
      lastSyncAt: conn.lastSyncAt,
      lastSyncError: conn.lastSyncError,
      tokenExpiresAt: conn.tokenExpiresAt,
      createdAt: conn.createdAt,
      updatedAt: conn.updatedAt,
    };
  }

  // ─── 3. Company files ─────────────────────────────────────────────────────

  /** Fetch the live list of MYOB company files from the MYOB API. */
  async listCompanyFiles(actor: AuthenticatedUser): Promise<MyobCompanyFile[]> {
    const clientId = this.requireOwner(actor);
    const conn = await this.requireConnection(clientId);
    const access = await this.tokens.ensureMyobAccessToken(conn);

    // Attempt live fetch from MYOB discovery endpoint
    const files = await this.myobOAuth.fetchCompanyFiles(access);

    if (!files.length) {
      // Modern MYOB Business: reconstruct from saved metadata
      const meta = this.metaOf(conn);
      if (meta.companyFileUri && meta.companyFileId) {
        return [
          {
            Id: meta.companyFileId,
            Name: meta.companyFileName ?? meta.companyFileId,
            Uri: meta.companyFileUri,
          },
        ];
      }
    }

    return files;
  }

  // ─── 4. Select / update company file ─────────────────────────────────────

  async selectCompany(actor: AuthenticatedUser, dto: MyobSelectCompanyDto) {
    const clientId = this.requireOwner(actor);
    const conn = await this.requireConnection(clientId);

    // Attempt to resolve the official legal name from the /Company endpoint
    let companyName = dto.companyFileName ?? dto.companyFileId;
    try {
      const access = await this.tokens.ensureMyobAccessToken(conn);
      const res = await fetch(`${dto.companyFileUri.replace(/\/$/, '')}/Company`, {
        headers: this.myobOAuth.apiHeaders(access),
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        if (typeof data['CompanyName'] === 'string') {
          companyName = data['CompanyName'];
          this.logger.log({ msg: 'myob_company_name_resolved', clientId, companyName });
        }
      }
    } catch (err) {
      this.logger.warn({
        msg: 'myob_company_metadata_fetch_failed',
        clientId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const currentMeta = this.metaOf(conn);
    const newMeta: MyobMetadata = {
      ...currentMeta,
      companyFileId: dto.companyFileId,
      companyFileName: companyName,
      companyFileUri: dto.companyFileUri,
    };

    await this.repo.upsertConnection({
      where: { clientId_provider: { clientId, provider: 'MYOB' } },
      create: {
        clientId,
        provider: 'MYOB',
        externalOrgId: dto.companyFileId,
        externalOrgName: companyName,
        accessTokenEnc: conn.accessTokenEnc,
        refreshTokenEnc: conn.refreshTokenEnc ?? undefined,
        tokenExpiresAt: conn.tokenExpiresAt ?? undefined,
        metadata: newMeta,
      },
      update: {
        externalOrgId: dto.companyFileId,
        externalOrgName: companyName,
        metadata: newMeta,
      },
    });

    // Advance onboarding to step 3 (company selected)
    await this.repo.patchConnectionMetadata(clientId, 'MYOB', {
      onboarding: {
        currentStep: 3,
        completedSteps: Array.from(
          new Set([...(currentMeta.onboarding?.completedSteps ?? [1, 2]), 2]),
        ),
        lastUpdated: new Date().toISOString(),
      },
    });

    // Persist to multi-company connection table
    await this.companyRepo.upsertCompany({
      clientId,
      companyFileId: dto.companyFileId,
      companyFileName: companyName,
      companyFileUri: dto.companyFileUri,
      makePrimary: true,
    });

    this.logger.log({ msg: 'myob_company_selected', clientId, companyFileId: dto.companyFileId });

    return {
      companyFileId: dto.companyFileId,
      companyFileName: companyName,
      companyFileUri: dto.companyFileUri,
    };
  }

  // ─── 5. Synced contacts ───────────────────────────────────────────────────

  async getSyncedContacts(
    actor: AuthenticatedUser,
    options: { page?: number; pageSize?: number; q?: string } = {},
  ) {
    const clientId = this.requireOwner(actor);
    const limit = Math.min(options.pageSize ?? 50, 100);
    const page = Math.max(options.page ?? 1, 1);
    const skip = (page - 1) * limit;

    if (options.q) {
      const all = await this.myobRepo.findSyncedContactsAll(clientId);
      const q = options.q.toLowerCase();
      const filtered = all.filter((r) => {
        const p = r.payload as Record<string, unknown>;
        const hay = [p['CompanyName'], p['FirstName'], p['LastName'], p['Email'], p['DisplayID']]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
      const total = filtered.length;
      return { items: filtered.slice(skip, skip + limit), total, page, pageSize: limit };
    }

    const [items, total] = await this.myobRepo.findSyncedContactsPage(clientId, skip, limit);
    return { items, total, page, pageSize: limit };
  }

  async getSyncedInvoices(
    actor: AuthenticatedUser,
    options: { page?: number; pageSize?: number; q?: string } = {},
  ) {
    const clientId = this.requireOwner(actor);
    const limit = Math.min(options.pageSize ?? 50, 100);
    const page = Math.max(options.page ?? 1, 1);
    const skip = (page - 1) * limit;

    if (options.q) {
      const all = await this.myobRepo.findSyncedResourceAll(clientId, 'Invoices');
      const q = options.q.toLowerCase();
      const filtered = all.filter((r) => {
        const p = r.payload as Record<string, unknown>;
        const docNum = String(p['Number'] ?? '').toLowerCase();
        const customer = (p['Customer'] ?? p['Contact']) as Record<string, unknown> | undefined;
        const customerName = String(
          customer?.['CompanyName'] ?? customer?.['Name'] ?? customer?.['DisplayID'] ?? '',
        ).toLowerCase();
        return docNum.includes(q) || customerName.includes(q);
      });
      const total = filtered.length;
      return { items: filtered.slice(skip, skip + limit), total, page, pageSize: limit };
    }

    const [items, total] = await this.repo.findSyncedRecordsPage(
      clientId,
      'MYOB',
      'Invoices',
      skip,
      limit,
    );
    return { items, total, page, pageSize: limit };
  }

  // ─── 6. Dashboard overview ────────────────────────────────────────────────

  async getDashboardOverview(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.myobRepo.findConnection(clientId);

    const meta = conn ? this.metaOf(conn) : {};
    const org = conn
      ? {
          id: conn.externalOrgId,
          name: (meta as MyobMetadata).companyFileName ?? conn.externalOrgName,
          lastSyncAt: conn.lastSyncAt,
        }
      : null;

    const metrics = {
      totalIncome: 0,
      totalExpenses: 0,
      netProfit: 0,
      cashAndBank: 0,
      accountsPayable: 0,
      accountsReceivable: 0,
    };

    if (conn) {
      // Aggregate P&L data
      const plDocs = await this.myobRepo.findSyncedReportData(clientId, 'ProfitAndLossSummary');
      for (const doc of plDocs) {
        const report = (doc.payload ?? {}) as Record<string, unknown>;
        const income = typeof report['TotalIncome'] === 'number' ? report['TotalIncome'] : 0;
        const expenses =
          typeof report['TotalExpenses'] === 'number'
            ? report['TotalExpenses']
            : typeof report['TotalCostOfSales'] === 'number'
              ? report['TotalCostOfSales']
              : 0;
        metrics.totalIncome += income;
        metrics.totalExpenses += expenses;
        metrics.netProfit +=
          typeof report['NetProfit'] === 'number' ? report['NetProfit'] : income - expenses;
      }

      // Aggregate balance sheet data
      const bsDocs = await this.myobRepo.findSyncedReportData(clientId, 'BalanceSheetSummary');
      for (const doc of bsDocs) {
        const report = (doc.payload ?? {}) as Record<string, unknown>;
        if (typeof report['TotalAssets'] === 'number') {
          metrics.cashAndBank += report['TotalAssets'];
        }
        if (typeof report['TotalLiabilities'] === 'number') {
          metrics.accountsPayable += report['TotalLiabilities'];
        }
      }
    }

    return { organisation: org, cards: metrics };
  }

  // ─── 7. Onboarding ────────────────────────────────────────────────────────

  async getOnboardingStatus(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const conn = await this.myobRepo.findConnection(clientId);
    if (!conn) {
      return { connected: false, currentStep: 1, completedSteps: [] };
    }
    const meta = this.metaOf(conn);
    const onboarding = meta.onboarding ?? { currentStep: 1, completedSteps: [], lastUpdated: null };
    const hasCompany = Boolean(meta.companyFileUri);
    return {
      connected: conn.status === 'connected',
      hasCompanySelected: hasCompany,
      currentStep: onboarding.currentStep,
      completedSteps: onboarding.completedSteps,
      lastUpdated: onboarding.lastUpdated,
    };
  }

  async updateOnboardingStatus(actor: AuthenticatedUser, dto: MyobUpdateOnboardingDto) {
    const clientId = this.requireOwner(actor);
    await this.requireConnection(clientId);

    const conn = await this.myobRepo.findConnection(clientId);
    const currentMeta = this.metaOf(conn!);
    const current = currentMeta.onboarding ?? { currentStep: 1, completedSteps: [] };

    const next = {
      currentStep: dto.currentStep ?? current.currentStep,
      completedSteps: dto.completedSteps
        ? Array.from(new Set([...current.completedSteps, ...dto.completedSteps]))
        : current.completedSteps,
      lastUpdated: new Date().toISOString(),
    };

    await this.repo.patchConnectionMetadata(clientId, 'MYOB', { onboarding: next });
    return next;
  }

  // ─── 8. Sync trigger ──────────────────────────────────────────────────────

  async triggerSync(actor: AuthenticatedUser, jobType: 'full' | 'incremental' = 'full') {
    const clientId = this.requireOwner(actor);
    await this.requireConnection(clientId);

    if (this.syncQueue) {
      const jobId = `MYOB:${clientId}:${randomUUID()}`;
      await this.syncQueue.add(
        'sync_MYOB',
        { clientId, provider: 'MYOB', jobType, requestedByUserId: actor.userId },
        { jobId, removeOnComplete: 500, removeOnFail: 1000 },
      );
      return { queued: true, ranInline: false, provider: 'MYOB', jobType, jobId };
    }

    // No Redis/queue: run inline (dev mode)
    await this.syncOrchestrator.run({
      clientId,
      provider: 'MYOB',
      jobType,
      requestedByUserId: actor.userId,
    });
    return { queued: false, ranInline: true, provider: 'MYOB', jobType };
  }

  // ─── 9. Contact / company mapping ────────────────────────────────────────

  async getUnmappedCompanies(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);

    const allContacts = await this.myobRepo.findSyncedContactsAll(clientId);
    const mappedIds = await this.myobRepo.findMappedOrIgnoredExternalIds(clientId, 'Customers');

    return allContacts
      .filter((r) => !mappedIds.has(r.externalId))
      .map((r) => {
        const p = (r.payload ?? {}) as Record<string, unknown>;
        return {
          externalId: r.externalId,
          companyName: p['CompanyName'] ?? null,
          firstName: p['FirstName'] ?? null,
          lastName: p['LastName'] ?? null,
          email: p['Email'] ?? null,
          displayId: p['DisplayID'] ?? null,
          isActive: p['IsActive'] ?? null,
          syncedAt: r.syncedAt,
        };
      });
  }

  async createOrgsFromContacts(actor: AuthenticatedUser, dto: MyobCreateOrgsDto) {
    const clientId = this.requireOwner(actor);
    const resourceType = dto.resourceType ?? 'Customers';

    const created = await Promise.all(
      dto.externalIds.map((externalId) =>
        this.myobRepo.upsertContactMapping({
          clientId,
          externalId,
          resourceType,
          status: 'PENDING',
          createdByUserId: actor.userId,
        }),
      ),
    );

    this.logger.log({
      msg: 'myob_bulk_mappings_created',
      clientId,
      count: created.length,
    });

    return { created: created.length, mappings: created };
  }

  async ignoreTenant(actor: AuthenticatedUser, dto: MyobIgnoreTenantDto) {
    const clientId = this.requireOwner(actor);
    const resourceType = dto.resourceType ?? 'Customers';

    await this.myobRepo.upsertContactMapping({
      clientId,
      externalId: dto.externalId,
      resourceType,
      status: 'IGNORED',
      createdByUserId: actor.userId,
    });

    return { externalId: dto.externalId, status: 'IGNORED' as ExternalMappingStatus };
  }

  async restoreTenant(actor: AuthenticatedUser, dto: MyobRestoreTenantDto) {
    const clientId = this.requireOwner(actor);
    const resourceType = dto.resourceType ?? 'Customers';

    const result = await this.myobRepo.updateContactMappingStatus(
      clientId,
      dto.externalId,
      resourceType,
      'PENDING',
    );

    if (result.count === 0) {
      throw new NotFoundException(
        `No mapping found for externalId '${dto.externalId}' to restore.`,
      );
    }

    return { externalId: dto.externalId, status: 'PENDING' as ExternalMappingStatus };
  }

  async getUnmappedContacts(actor: AuthenticatedUser, externalOrgId?: string) {
    const clientId = this.requireOwner(actor);

    // Fetch contacts from whichever resource type was synced
    const [customers, suppliers] = await Promise.all([
      this.myobRepo.findSyncedContactsAll(clientId),
      this.myobRepo.findSyncedResourceAll(clientId, 'Suppliers'),
    ]);

    const allContacts = [...customers, ...suppliers];
    const [mappedCustomers, mappedSuppliers] = await Promise.all([
      this.myobRepo.findMappedOrIgnoredExternalIds(clientId, 'Customers'),
      this.myobRepo.findMappedOrIgnoredExternalIds(clientId, 'Suppliers'),
    ]);

    const unmapped = allContacts.filter((r) => {
      const resourceType = customers.includes(r) ? 'Customers' : 'Suppliers';
      return resourceType === 'Customers'
        ? !mappedCustomers.has(r.externalId)
        : !mappedSuppliers.has(r.externalId);
    });

    return unmapped.map((r) => {
      const p = (r.payload ?? {}) as Record<string, unknown>;
      return {
        externalId: r.externalId,
        companyName: p['CompanyName'] ?? null,
        firstName: p['FirstName'] ?? null,
        lastName: p['LastName'] ?? null,
        email: p['Email'] ?? null,
        displayId: p['DisplayID'] ?? null,
        isActive: p['IsActive'] ?? null,
        syncedAt: r.syncedAt,
      };
    });
  }

  async createContactFromMyob(actor: AuthenticatedUser, dto: MyobCreateContactDto) {
    const clientId = this.requireOwner(actor);
    const resourceType = dto.resourceType ?? 'Customers';

    const existing = await this.myobRepo.findContactMapping(clientId, dto.externalId, resourceType);
    if (existing?.status === 'MAPPED') {
      return { mapping: existing, alreadyMapped: true };
    }

    const mapping = await this.myobRepo.upsertContactMapping({
      clientId,
      externalId: dto.externalId,
      resourceType,
      status: 'PENDING',
      notes: dto.notes,
      createdByUserId: actor.userId,
    });

    this.logger.log({ msg: 'myob_contact_mapping_created', clientId, externalId: dto.externalId });
    return { mapping, alreadyMapped: false };
  }

  async mapContactFromMyob(actor: AuthenticatedUser, dto: MyobMapContactDto) {
    const clientId = this.requireOwner(actor);
    const resourceType = dto.resourceType ?? 'Customers';

    const mapping = await this.myobRepo.upsertContactMapping({
      clientId,
      externalId: dto.externalId,
      resourceType,
      status: 'MAPPED',
      crmLeadId: dto.crmLeadId,
      createdByUserId: actor.userId,
    });

    this.logger.log({
      msg: 'myob_contact_mapped',
      clientId,
      externalId: dto.externalId,
      crmLeadId: dto.crmLeadId,
    });

    return { mapping };
  }

  // ─── 10. Disconnect helper (used by controller) ───────────────────────────

  async disconnect(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    const deleted = await this.repo.deleteConnections(clientId, 'MYOB');
    await this.companyRepo.deactivateAll(clientId);
    this.logger.log({ msg: 'myob_disconnected', clientId });
    return { disconnected: deleted.count > 0, provider: 'MYOB' };
  }

  // ─── 11. Multi-company management (Xero-parity) ──────────────────────────

  async listConnectedCompanies(actor: AuthenticatedUser) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.ensureSinglePrimary(clientId);
    return this.companyRepo.findAll(clientId);
  }

  async disconnectCompanyFile(actor: AuthenticatedUser, companyFileId: string) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.setIgnored(clientId, companyFileId, true);
    await this.companyRepo.ensureSinglePrimary(clientId);

    const remaining = await this.companyRepo.findAllForClient(clientId);
    if (remaining.length === 0) {
      await this.disconnect(actor);
      return { disconnected: true, companyFileId, fullDisconnect: true };
    }
    return { disconnected: true, companyFileId, remainingCompanies: remaining.length };
  }

  async setPrimaryCompanyFile(actor: AuthenticatedUser, companyFileId: string) {
    const clientId = this.requireOwner(actor);
    const updated = await this.companyRepo.setPrimary(clientId, companyFileId);
    return { updated: Boolean(updated) };
  }

  async setCompanyFileIgnored(actor: AuthenticatedUser, companyFileId: string, ignored: boolean) {
    const clientId = this.requireOwner(actor);
    await this.companyRepo.setIgnored(clientId, companyFileId, ignored);
    return { updated: true };
  }

  async retrySyncAll(actor: AuthenticatedUser) {
    return this.triggerSync(actor);
  }
}

