import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { IntegrationEntityMappingService } from '../integration-entity-mapping.service';
import { XeroRepository } from './xero.repository';
import { XeroOAuthService } from './xero-oauth.service';
import { XeroLoggerService } from './xero-logger.service';
import { XeroCompanyRepository } from './xero-company.repository';
import { parseXeroAccountingSettings } from './xero-accounting-settings.util';
import { accountIdFromSyncedPayload } from './xero-account-resolve.util';
import {
  parseOrganisationBaseCurrency,
  parseXeroBaseCurrency,
} from './xero-data-integrity.util';

export interface XeroContactPayload {
  portalId: string;
  name: string;
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
  accountNumber?: string;
  taxNumber?: string;
  isSupplier?: boolean;
  isCustomer?: boolean;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  region?: string;
  postalCode?: string;
  country?: string;
}

export interface XeroInvoiceLineItem {
  description: string;
  quantity: number;
  unitAmount: number;
  accountCode?: string;
  taxType?: string;
  itemCode?: string;
}

export interface XeroInvoicePayload {
  portalId: string;
  type: 'ACCREC' | 'ACCPAY';
  contactXeroId: string;
  lineItems: XeroInvoiceLineItem[];
  date?: string;
  dueDate?: string;
  reference?: string;
  currencyCode?: string;
  status?: 'DRAFT' | 'SUBMITTED' | 'AUTHORISED';
}

@Injectable()
export class XeroPushService {
  private readonly logger = new Logger(XeroPushService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: IntegrationTokenService,
    private readonly xeroRepo: XeroRepository,
    private readonly companyRepo: XeroCompanyRepository,
    private readonly xeroOAuth: XeroOAuthService,
    private readonly xeroLogger: XeroLoggerService,
    private readonly syncLog: IntegrationSyncLogService,
    private readonly entityMapping: IntegrationEntityMappingService,
  ) {}

  // ─── Push Contact (Portal360 → Xero) ─────────────────────────────────────────

  async pushContact(
    clientId: string,
    payload: XeroContactPayload,
  ): Promise<{ xeroId: string } | null> {
    const conn = await this.xeroRepo.findConnection(clientId);
    if (!conn) return null;

    const tenantId = await this.getPrimaryTenantId(clientId);
    if (!tenantId) {
      this.logger.warn({ msg: 'xero_push_contact_no_tenant', clientId });
      return null;
    }

    const access = await this.tokens.ensureXeroAccessToken(conn);
    const xero = await this.xeroOAuth.buildClient(access);
    const start = Date.now();

    const existingMapping = await this.entityMapping.findByPortalId(
      clientId, 'XERO', 'Contact', payload.portalId,
    );

    try {
      const contactBody: Record<string, unknown> = {
        name: payload.name,
        emailAddress: payload.email,
        phones: payload.phone
          ? [{ phoneType: 'DEFAULT', phoneNumber: payload.phone }]
          : undefined,
        firstName: payload.firstName,
        lastName: payload.lastName,
        accountNumber: payload.accountNumber,
        taxNumber: payload.taxNumber,
        isSupplier: payload.isSupplier ?? false,
        isCustomer: payload.isCustomer ?? true,
        addresses: payload.addressLine1
          ? [
              {
                addressType: 'STREET',
                addressLine1: payload.addressLine1,
                addressLine2: payload.addressLine2,
                city: payload.city,
                region: payload.region,
                postalCode: payload.postalCode,
                country: payload.country,
              },
            ]
          : undefined,
      };

      let xeroId: string;
      let operation: 'CREATE' | 'UPDATE';

      if (existingMapping?.externalId) {
        // UPDATE — use the existing Xero ContactID
        xeroId = existingMapping.externalId;
        operation = 'UPDATE';
        (contactBody as any).contactID = xeroId;
        const resp = await xero.accountingApi.updateContact(
          tenantId,
          xeroId,
          { contacts: [contactBody as any] },
        ) as any;
        const updated = resp?.body?.contacts?.[0];
        if (updated) {
          await this.xeroRepo.upsertSyncedResourcePage(clientId, 'Contacts', [updated]);
        }
      } else {
        // CREATE
        operation = 'CREATE';
        const resp = await xero.accountingApi.createContacts(
          tenantId,
          { contacts: [contactBody as any] },
        ) as any;
        const created = resp?.body?.contacts?.[0];
        if (!created?.contactID) throw new Error('Xero did not return a contact ID');
        xeroId = created.contactID;
        await this.xeroRepo.upsertSyncedResourcePage(clientId, 'Contacts', [created]);
      }

      await this.entityMapping.upsertMapping({
        clientId, provider: 'XERO',
        portalEntityType: 'Contact', portalEntityId: payload.portalId,
        externalEntityType: 'Contacts', externalId: xeroId,
        syncDirection: 'outbound', syncStatus: 'synced',
      });

      await this.syncLog.log({
        clientId, provider: 'XERO', syncDirection: 'outbound',
        entityType: 'Contacts', entityId: xeroId, operation,
        status: 'success', triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });

      await this.xeroLogger.logEvent({
        clientId, tenantId,
        event: 'CONTACT_SYNCED',
        status: 'success',
        resource: 'Contacts',
        meta: { portalId: payload.portalId, xeroId, operation, direction: 'outbound' },
      });

      return { xeroId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XERO', syncDirection: 'outbound',
        entityType: 'Contacts', entityId: payload.portalId, operation: 'CREATE',
        status: 'error', errorMessage: msg, triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });
      await this.entityMapping.markError(clientId, 'XERO', 'Contact', payload.portalId, { error: msg });
      this.logger.warn({ msg: 'xero_push_contact_failed', clientId, portalId: payload.portalId, error: msg });
      return null;
    }
  }

  // ─── Push Invoice (Portal360 → Xero) ─────────────────────────────────────────

  async pushInvoice(
    clientId: string,
    payload: XeroInvoicePayload,
  ): Promise<{ xeroId: string; invoiceNumber?: string } | null> {
    const conn = await this.xeroRepo.findConnection(clientId);
    if (!conn) return null;

    const tenantId = await this.getPrimaryTenantId(clientId);
    if (!tenantId) return null;

    const access = await this.tokens.ensureXeroAccessToken(conn);
    const xero = await this.xeroOAuth.buildClient(access);
    const start = Date.now();

    const existingMapping = await this.entityMapping.findByPortalId(
      clientId, 'XERO', 'Invoice', payload.portalId,
    );

    try {
      const settings = parseXeroAccountingSettings(conn.metadata);
      const defaultAccount =
        payload.type === 'ACCPAY'
          ? settings.expenseAccountCode
          : settings.revenueAccountCode;
      const defaultTax =
        payload.type === 'ACCPAY'
          ? settings.defaultPurchaseTaxType
          : settings.defaultSalesTaxType;

      const invoiceBody: Record<string, unknown> = {
        type: payload.type,
        contact: { contactID: payload.contactXeroId },
        date: payload.date,
        dueDate: payload.dueDate,
        reference: payload.reference,
        currencyCode:
          payload.currencyCode ??
          (await this.resolveBaseCurrencyCode(clientId, conn.metadata)),
        status: payload.status ?? 'DRAFT',
        lineItems: payload.lineItems.map((li) => ({
          description: li.description,
          quantity: li.quantity,
          unitAmount: li.unitAmount,
          accountCode: li.accountCode ?? defaultAccount,
          taxType: li.taxType ?? defaultTax,
          itemCode: li.itemCode,
        })),
      };

      let xeroId: string;
      let invoiceNumber: string | undefined;
      let operation: 'CREATE' | 'UPDATE';

      if (existingMapping?.externalId) {
        xeroId = existingMapping.externalId;
        operation = 'UPDATE';
        (invoiceBody as any).invoiceID = xeroId;
        const resp = await xero.accountingApi.updateInvoice(
          tenantId,
          xeroId,
          { invoices: [invoiceBody as any] },
        ) as any;
        const updated = resp?.body?.invoices?.[0];
        invoiceNumber = updated?.invoiceNumber;
        if (updated) {
          await this.xeroRepo.upsertSyncedResourcePage(clientId, 'Invoices', [updated]);
        }
      } else {
        operation = 'CREATE';
        const resp = await xero.accountingApi.createInvoices(
          tenantId,
          { invoices: [invoiceBody as any] },
        ) as any;
        const created = resp?.body?.invoices?.[0];
        if (!created?.invoiceID) throw new Error('Xero did not return an invoice ID');
        xeroId = created.invoiceID;
        invoiceNumber = created.invoiceNumber;
        await this.xeroRepo.upsertSyncedResourcePage(clientId, 'Invoices', [created]);
      }

      await this.entityMapping.upsertMapping({
        clientId, provider: 'XERO',
        portalEntityType: 'Invoice', portalEntityId: payload.portalId,
        externalEntityType: 'Invoices', externalId: xeroId,
        syncDirection: 'outbound', syncStatus: 'synced',
      });

      await this.syncLog.log({
        clientId, provider: 'XERO', syncDirection: 'outbound',
        entityType: 'Invoices', entityId: xeroId, operation,
        status: 'success', triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });

      return { xeroId, invoiceNumber };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XERO', syncDirection: 'outbound',
        entityType: 'Invoices', entityId: payload.portalId, operation: 'CREATE',
        status: 'error', errorMessage: msg, triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });
      this.logger.warn({ msg: 'xero_push_invoice_failed', clientId, error: msg });
      return null;
    }
  }

  // ─── Record Payment (Portal360 → Xero) ───────────────────────────────────────

  async recordPayment(
    clientId: string,
    payload: {
      portalId: string;
      invoiceXeroId: string;
      accountXeroId?: string;
      amount: number;
      date: string;
      reference?: string;
    },
  ): Promise<{ xeroId: string } | null> {
    const conn = await this.xeroRepo.findConnection(clientId);
    if (!conn) return null;

    const tenantId = await this.getPrimaryTenantId(clientId);
    if (!tenantId) return null;

    const settings = parseXeroAccountingSettings(conn.metadata);
    let accountXeroId = payload.accountXeroId?.trim();
    if (!accountXeroId && settings.paymentAccountCode) {
      accountXeroId =
        (await this.resolveAccountIdByCode(clientId, settings.paymentAccountCode)) ?? undefined;
    }
    if (!accountXeroId) {
      this.logger.warn({
        msg: 'xero_push_payment_missing_account',
        clientId,
        hint: 'Set default bank account in Xero Settings or pass accountXeroId',
      });
      return null;
    }

    const access = await this.tokens.ensureXeroAccessToken(conn);
    const xero = await this.xeroOAuth.buildClient(access);
    const start = Date.now();

    try {
      const paymentBody = {
        invoice: { invoiceID: payload.invoiceXeroId },
        account: { accountID: accountXeroId },
        amount: payload.amount,
        date: payload.date,
        reference: payload.reference,
      };

      const resp = await xero.accountingApi.createPayment(
        tenantId,
        paymentBody as any,
      ) as any;

      const created = resp?.body?.payments?.[0];
      if (!created?.paymentID) throw new Error('Xero did not return a payment ID');

      await this.xeroRepo.upsertSyncedResourcePage(clientId, 'Payments', [created]);

      await this.entityMapping.upsertMapping({
        clientId, provider: 'XERO',
        portalEntityType: 'Payment', portalEntityId: payload.portalId,
        externalEntityType: 'Payments', externalId: created.paymentID,
        syncDirection: 'outbound', syncStatus: 'synced',
      });

      await this.syncLog.log({
        clientId, provider: 'XERO', syncDirection: 'outbound',
        entityType: 'Payments', entityId: created.paymentID, operation: 'CREATE',
        status: 'success', triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });

      return { xeroId: created.paymentID };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XERO', syncDirection: 'outbound',
        entityType: 'Payments', entityId: payload.portalId, operation: 'CREATE',
        status: 'error', errorMessage: msg, triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });
      this.logger.warn({ msg: 'xero_push_payment_failed', clientId, error: msg });
      return null;
    }
  }

  // ─── Bulk Push ────────────────────────────────────────────────────────────────

  async bulkPushContacts(clientId: string): Promise<{ pushed: number; failed: number; errors: string[] }> {
    const leads = await this.prisma.crmLead.findMany({
      where: { clientId },
      select: { id: true, title: true, firstName: true, lastName: true, email: true, phone: true, companyName: true },
    });
    let pushed = 0;
    let failed = 0;
    const errors: string[] = [];
    for (const lead of leads) {
      const name =
        lead.companyName?.trim() ||
        `${lead.firstName ?? ''} ${lead.lastName ?? ''}`.trim() ||
        lead.title;
      if (!name) { failed++; continue; }
      try {
        const result = await this.pushContact(clientId, {
          portalId: lead.id,
          name,
          email: lead.email ?? undefined,
          phone: lead.phone ?? undefined,
          firstName: lead.firstName ?? undefined,
          lastName: lead.lastName ?? undefined,
        });
        result ? pushed++ : failed++;
      } catch {
        failed++;
        errors.push(`lead:${lead.id}`);
      }
    }
    return { pushed, failed, errors };
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────────

  private async resolveBaseCurrencyCode(
    clientId: string,
    metadata: unknown,
  ): Promise<string> {
    const fromMeta = parseXeroBaseCurrency(metadata);
    if (fromMeta) return fromMeta;
    const orgRows = await this.xeroRepo.findSyncedRecordsAll(clientId, 'Organisation');
    for (const row of orgRows) {
      const p = row.payload as Record<string, unknown>;
      const code = parseOrganisationBaseCurrency(p);
      if (code) return code;
    }
    return 'AUD';
  }

  private async resolveAccountIdByCode(
    clientId: string,
    code: string,
  ): Promise<string | null> {
    const rows = await this.xeroRepo.findSyncedRecordsAll(clientId, 'Accounts');
    for (const row of rows) {
      const p = row.payload as Record<string, unknown>;
      const id = accountIdFromSyncedPayload(p, code);
      if (id) return id;
    }
    return null;
  }

  private async getPrimaryTenantId(clientId: string): Promise<string | null> {
    // findAllForClient orders by isPrimary desc — first result is the primary tenant
    const tenants = await this.companyRepo.findAllForClient(clientId);
    return tenants[0]?.tenantId ?? null;
  }
}
