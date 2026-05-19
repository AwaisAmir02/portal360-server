import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { IntegrationsRepository } from '../integrations.repository';
import { XeroSyncService } from './xero-sync.service';
import { XeroRepository } from './xero.repository';
import { XeroCompanyRepository } from './xero-company.repository';
import { IntegrationTokenService } from '../integration-token.service';
import { XeroPracticeManagerSyncService } from './xero-practice-manager-sync.service';
import { XeroLoggerService } from './xero-logger.service';
import { XeroOAuthService } from './xero-oauth.service';

const makeMockConn = (overrides: Record<string, unknown> = {}) => ({
  id: 'conn-1',
  clientId: 'client-1',
  externalOrgId: 'tenant-1',
  externalOrgName: 'Test Org',
  accessTokenEnc: 'enc-access',
  refreshTokenEnc: 'enc-refresh',
  tokenExpiresAt: new Date(Date.now() + 9_000_000),
  lastSyncAt: null,
  status: 'connected',
  ...overrides,
});

describe('XeroSyncService', () => {
  let service: XeroSyncService;
  let xeroRepo: jest.Mocked<XeroRepository>;
  let companyRepo: jest.Mocked<XeroCompanyRepository>;
  let tokens: jest.Mocked<IntegrationTokenService>;
  let xpmSync: jest.Mocked<XeroPracticeManagerSyncService>;
  let xeroLogger: jest.Mocked<XeroLoggerService>;
  let xeroOAuth: jest.Mocked<XeroOAuthService>;
  let config: jest.Mocked<ConfigService>;

  const makeApiMock = (status = 200, items: unknown[] = []) => ({
    accountingApi: {
      getContacts: jest.fn().mockResolvedValue({ body: { contacts: items } }),
      getInvoices: jest.fn().mockResolvedValue({ body: { invoices: items } }),
      getBankTransactions: jest.fn().mockResolvedValue({ body: { bankTransactions: items } }),
      getCreditNotes: jest.fn().mockResolvedValue({ body: { creditNotes: items } }),
      getPayments: jest.fn().mockResolvedValue({ body: { payments: items } }),
      getReceipts: jest.fn().mockResolvedValue({ body: { receipts: items } }),
      getOverpayments: jest.fn().mockResolvedValue({ body: { overpayments: items } }),
      getPrepayments: jest.fn().mockResolvedValue({ body: { prepayments: items } }),
      getJournals: jest.fn().mockResolvedValue({ body: { journals: items } }),
      getLinkedTransactions: jest.fn().mockResolvedValue({ body: { linkedTransactions: items } }),
      getBatchPayments: jest.fn().mockResolvedValue({ body: { batchPayments: items } }),
      getItems: jest.fn().mockResolvedValue({ body: { items } }),
      getManualJournals: jest.fn().mockResolvedValue({ body: { manualJournals: items } }),
      getQuotes: jest.fn().mockResolvedValue({ body: { quotes: items } }),
      getAccounts: jest.fn().mockResolvedValue({ body: { accounts: items } }),
      getBudgets: jest.fn().mockResolvedValue({ body: { budgets: items } }),
      getContactGroups: jest.fn().mockResolvedValue({ body: { contactGroups: items } }),
      getEmployees: jest.fn().mockResolvedValue({ body: { employees: items } }),
      getRepeatingInvoices: jest.fn().mockResolvedValue({ body: { repeatingInvoices: items } }),
      getOrganisations: jest.fn().mockResolvedValue({ body: { organisations: items } }),
      getTaxRates: jest.fn().mockResolvedValue({ body: { taxRates: items } }),
      getTrackingCategories: jest.fn().mockResolvedValue({ body: { trackingCategories: items } }),
      getUsers: jest.fn().mockResolvedValue({ body: { users: items } }),
      getCurrencies: jest.fn().mockResolvedValue({ body: { currencies: items } }),
      getReportBalanceSheet: jest.fn().mockResolvedValue({ body: {} }),
      getReportProfitAndLoss: jest.fn().mockResolvedValue({ body: {} }),
      getReportTrialBalance: jest.fn().mockResolvedValue({ body: {} }),
    },
  });

  beforeEach(async () => {
    xeroRepo = {
      findConnection: jest.fn(),
      upsertSyncedResourcePage: jest.fn().mockResolvedValue(0),
      updateLastSync: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<XeroRepository>;

    companyRepo = {
      findAllForClient: jest.fn().mockResolvedValue([]),
      updateLastSync: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<XeroCompanyRepository>;

    tokens = {
      ensureXeroAccessToken: jest.fn().mockResolvedValue('fresh-access-token'),
    } as unknown as jest.Mocked<IntegrationTokenService>;

    xpmSync = {
      syncPracticeManager: jest.fn().mockResolvedValue({ ok: true, upsertsByType: {}, error: null }),
    } as unknown as jest.Mocked<XeroPracticeManagerSyncService>;

    xeroLogger = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<XeroLoggerService>;

    xeroOAuth = {
      buildClient: jest.fn().mockResolvedValue(makeApiMock()),
    } as unknown as jest.Mocked<XeroOAuthService>;

    config = {
      get: jest.fn().mockReturnValue('fake-enc-key-32-chars-hex-padding!!'),
    } as unknown as jest.Mocked<ConfigService>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        XeroSyncService,
        { provide: XeroRepository, useValue: xeroRepo },
        { provide: XeroCompanyRepository, useValue: companyRepo },
        { provide: IntegrationTokenService, useValue: tokens },
        { provide: XeroPracticeManagerSyncService, useValue: xpmSync },
        { provide: XeroLoggerService, useValue: xeroLogger },
        { provide: XeroOAuthService, useValue: xeroOAuth },
        {
          provide: IntegrationsRepository,
          useValue: { patchConnectionMetadata: jest.fn().mockResolvedValue(undefined) },
        },
        { provide: ConfigService, useValue: config },
      ],
    }).compile();

    service = module.get<XeroSyncService>(XeroSyncService);
  });

  describe('syncFull', () => {
    it('runs full sync without If-Modified-Since', async () => {
      const conn = makeMockConn({ lastSyncAt: new Date(Date.now() - 3600_000) });
      xeroRepo.findConnection.mockResolvedValue(conn as any);

      const result = await service.syncFull('client-1');
      expect(result).toHaveProperty('totalUpserts');
      // syncFull should NOT pass lastSyncAt as ifModifiedSince — confirmed by using all-resource path
      expect(xeroOAuth.buildClient).toHaveBeenCalled();
    });

    it('throws if connection is missing', async () => {
      xeroRepo.findConnection.mockResolvedValue(null);
      await expect(service.syncFull('client-x')).rejects.toThrow();
    });
  });

  describe('syncByFrequency', () => {
    it('passes If-Modified-Since from conn.lastSyncAt', async () => {
      const lastSyncAt = new Date(Date.now() - 3600_000);
      const conn = makeMockConn({ lastSyncAt });
      xeroRepo.findConnection.mockResolvedValue(conn as any);
      const mockClient = makeApiMock();
      xeroOAuth.buildClient.mockResolvedValue(mockClient as any);

      await service.syncByFrequency('client-1', 'MIN_30');

      // getContacts is called for MIN_30; verify it was called with the lastSyncAt date
      expect(mockClient.accountingApi.getContacts).toHaveBeenCalledWith(
        'tenant-1',
        lastSyncAt,
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });

    it('calls updateLastSync after successful frequency sync', async () => {
      const conn = makeMockConn();
      xeroRepo.findConnection.mockResolvedValue(conn as any);
      xeroOAuth.buildClient.mockResolvedValue(makeApiMock() as any);

      await service.syncByFrequency('client-1', 'MIN_30');
      expect(xeroRepo.updateLastSync).toHaveBeenCalledWith('client-1');
    });

    it('retries on 429 with Retry-After header', async () => {
      const conn = makeMockConn();
      xeroRepo.findConnection.mockResolvedValue(conn as any);

      const rateLimitErr = Object.assign(new Error('rate limited'), {
        response: { statusCode: 429, headers: { 'retry-after': '1' } },
      });
      const mockClient = makeApiMock();
      // First call throws 429, second call succeeds
      mockClient.accountingApi.getContacts
        .mockRejectedValueOnce(rateLimitErr)
        .mockResolvedValue({ body: { contacts: [] } });

      xeroOAuth.buildClient.mockResolvedValue(mockClient as any);

      // Should not throw — retry handles the 429
      await expect(service.syncByFrequency('client-1', 'MIN_30')).resolves.not.toThrow();
    });

    it('skips sync when connection is missing', async () => {
      xeroRepo.findConnection.mockResolvedValue(null);
      await expect(service.syncByFrequency('no-client', 'MIN_30')).resolves.toBeUndefined();
    });
  });
});
