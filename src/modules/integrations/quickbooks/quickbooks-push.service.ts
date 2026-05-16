import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { IntegrationEntityMappingService } from '../integration-entity-mapping.service';
import { QuickbooksRepository } from './quickbooks.repository';

// QuickBooks uses node-quickbooks or direct OAuth2 REST calls
// SDK: intuit-oauth + quickbooks-js are already installed per package.json
// We use the existing QB OAuth flow for tokens

const QB_BASE_URL_PROD = 'https://quickbooks.api.intuit.com/v3/company';
const QB_BASE_URL_SANDBOX = 'https://sandbox-quickbooks.api.intuit.com/v3/company';

export interface QbCustomerPayload {
    portalId: string;
    displayName: string;
    firstName?: string;
    lastName?: string;
    email?: string;
    phone?: string;
    companyName?: string;
    billAddrLine1?: string;
    billAddrCity?: string;
    billAddrCountry?: string;
    taxable?: boolean;
}

export interface QbInvoiceLineItem {
    description: string;
    amount: number;
    quantity?: number;
    unitPrice?: number;
    itemRef?: string;
    accountRef?: string;
}

export interface QbInvoicePayload {
    portalId: string;
    customerQbId: string;
    lineItems: QbInvoiceLineItem[];
    txnDate?: string;
    dueDate?: string;
    docNumber?: string;
    currencyCode?: string;
}

@Injectable()
export class QuickBooksPushService {
    private readonly logger = new Logger(QuickBooksPushService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly tokens: IntegrationTokenService,
        private readonly repo: QuickbooksRepository,
        private readonly syncLog: IntegrationSyncLogService,
        private readonly entityMapping: IntegrationEntityMappingService,
    ) { }

    // ─── Push Customer (Portal360 → QuickBooks) ───────────────────────────────────

    async pushCustomer(
        clientId: string,
        payload: QbCustomerPayload,
    ): Promise<{ qbId: string } | null> {
        const conn = await this.repo.findConnection(clientId);
        if (!conn?.externalOrgId) return null;

        const access = await this.tokens.ensureQuickbooksAccessToken(conn);
        const realmId = conn.externalOrgId;
        const start = Date.now();

        const existingMapping = await this.entityMapping.findByPortalId(
            clientId, 'QUICKBOOKS', 'Contact', payload.portalId,
        );

        try {
            let qbId: string;
            let operation: 'CREATE' | 'UPDATE';

            const baseUrl = this.getBaseUrl(conn);

            if (existingMapping?.externalId) {
                // UPDATE — need to fetch current SyncToken first
                qbId = existingMapping.externalId;
                operation = 'UPDATE';
                const current = await this.fetchJson(access, `${baseUrl}/${realmId}/customer/${qbId}`);
                const syncToken = (current?.Customer as Record<string, unknown>)?.SyncToken ?? '0';

                const body: Record<string, unknown> = {
                    ...this.buildCustomerBody(payload),
                    Id: qbId,
                    SyncToken: String(syncToken),
                };

                const resp = await this.postJson(
                    access,
                    `${baseUrl}/${realmId}/customer`,
                    body,
                );
                qbId = (resp?.Customer as Record<string, unknown>)?.Id as string ?? qbId;
            } else {
                operation = 'CREATE';
                const body: Record<string, unknown> = this.buildCustomerBody(payload);
                const resp = await this.postJson(
                    access,
                    `${baseUrl}/${realmId}/customer`,
                    body,
                );
                qbId = (resp?.Customer as Record<string, unknown>)?.Id as string;
                if (!qbId) throw new Error('QuickBooks did not return a customer ID');
            }

            await this.entityMapping.upsertMapping({
                clientId, provider: 'QUICKBOOKS',
                portalEntityType: 'Contact', portalEntityId: payload.portalId,
                externalEntityType: 'Customer', externalId: qbId,
                syncDirection: 'outbound', syncStatus: 'synced',
            });

            await this.syncLog.log({
                clientId, provider: 'QUICKBOOKS', syncDirection: 'outbound',
                entityType: 'Customer', entityId: qbId, operation,
                status: 'success', triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });

            return { qbId };
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await this.syncLog.log({
                clientId, provider: 'QUICKBOOKS', syncDirection: 'outbound',
                entityType: 'Customer', entityId: payload.portalId, operation: 'CREATE',
                status: 'error', errorMessage: msg, triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });
            await this.entityMapping.markError(clientId, 'QUICKBOOKS', 'Contact', payload.portalId, { error: msg });
            this.logger.warn({ msg: 'qb_push_customer_failed', clientId, error: msg });
            return null;
        }
    }

    // ─── Push Invoice (Portal360 → QuickBooks) ────────────────────────────────────

    async pushInvoice(
        clientId: string,
        payload: QbInvoicePayload,
    ): Promise<{ qbId: string; docNumber?: string } | null> {
        const conn = await this.repo.findConnection(clientId);
        if (!conn?.externalOrgId) return null;

        const access = await this.tokens.ensureQuickbooksAccessToken(conn);
        const realmId = conn.externalOrgId;
        const start = Date.now();
        const baseUrl = this.getBaseUrl(conn);

        const existingMapping = await this.entityMapping.findByPortalId(
            clientId, 'QUICKBOOKS', 'Invoice', payload.portalId,
        );

        try {
            let qbId: string;
            let docNumber: string | undefined;
            let operation: 'CREATE' | 'UPDATE';

            if (existingMapping?.externalId) {
                qbId = existingMapping.externalId;
                operation = 'UPDATE';
                const current = await this.fetchJson(access, `${baseUrl}/${realmId}/invoice/${qbId}`);
                const syncToken = (current?.Invoice as Record<string, unknown>)?.SyncToken ?? '0';
                const body: Record<string, unknown> = {
                    ...this.buildInvoiceBody(payload),
                    Id: qbId,
                    SyncToken: String(syncToken),
                };
                const resp = await this.postJson(access, `${baseUrl}/${realmId}/invoice`, body);
                qbId = (resp?.Invoice as Record<string, unknown>)?.Id as string ?? qbId;
                docNumber = (resp?.Invoice as Record<string, unknown>)?.DocNumber as string | undefined;
            } else {
                operation = 'CREATE';
                const body: Record<string, unknown> = this.buildInvoiceBody(payload);
                const resp = await this.postJson(access, `${baseUrl}/${realmId}/invoice`, body);
                qbId = (resp?.Invoice as Record<string, unknown>)?.Id as string;
                docNumber = (resp?.Invoice as Record<string, unknown>)?.DocNumber as string | undefined;
                if (!qbId) throw new Error('QuickBooks did not return an invoice ID');
            }

            await this.entityMapping.upsertMapping({
                clientId, provider: 'QUICKBOOKS',
                portalEntityType: 'Invoice', portalEntityId: payload.portalId,
                externalEntityType: 'Invoice', externalId: qbId,
                syncDirection: 'outbound', syncStatus: 'synced',
            });

            await this.syncLog.log({
                clientId, provider: 'QUICKBOOKS', syncDirection: 'outbound',
                entityType: 'Invoice', entityId: qbId, operation,
                status: 'success', triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });

            return { qbId, docNumber };
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await this.syncLog.log({
                clientId, provider: 'QUICKBOOKS', syncDirection: 'outbound',
                entityType: 'Invoice', entityId: payload.portalId, operation: 'CREATE',
                status: 'error', errorMessage: msg, triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });
            this.logger.warn({ msg: 'qb_push_invoice_failed', clientId, error: msg });
            return null;
        }
    }

    // ─── Push Payment (Portal360 → QuickBooks) ───────────────────────────────────

    async pushPayment(
        clientId: string,
        payload: {
            portalId: string;
            customerQbId: string;
            totalAmt: number;
            txnDate?: string;
            invoiceQbId?: string;
            privateNote?: string;
        },
    ): Promise<{ qbId: string } | null> {
        const conn = await this.repo.findConnection(clientId);
        if (!conn?.externalOrgId) return null;

        const access = await this.tokens.ensureQuickbooksAccessToken(conn);
        const realmId = conn.externalOrgId;
        const start = Date.now();
        const baseUrl = this.getBaseUrl(conn);

        try {
            const body: Record<string, unknown> = {
                CustomerRef: { value: payload.customerQbId },
                TotalAmt: payload.totalAmt,
                TxnDate: payload.txnDate,
                PrivateNote: payload.privateNote,
            };
            if (payload.invoiceQbId) {
                body['Line'] = [
                    { Amount: payload.totalAmt, LinkedTxn: [{ TxnId: payload.invoiceQbId, TxnType: 'Invoice' }] },
                ];
            }
            const resp = await this.postJson(access, `${baseUrl}/${realmId}/payment`, body);
            const qbId = (resp?.Payment as Record<string, unknown>)?.Id as string;
            if (!qbId) throw new Error('QuickBooks did not return a payment ID');

            await this.entityMapping.upsertMapping({
                clientId, provider: 'QUICKBOOKS',
                portalEntityType: 'Payment', portalEntityId: payload.portalId,
                externalEntityType: 'Payment', externalId: qbId,
                syncDirection: 'outbound', syncStatus: 'synced',
            });

            await this.syncLog.log({
                clientId, provider: 'QUICKBOOKS', syncDirection: 'outbound',
                entityType: 'Payment', entityId: qbId, operation: 'CREATE',
                status: 'success', triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });

            return { qbId };
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await this.syncLog.log({
                clientId, provider: 'QUICKBOOKS', syncDirection: 'outbound',
                entityType: 'Payment', entityId: payload.portalId, operation: 'CREATE',
                status: 'error', errorMessage: msg, triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });
            this.logger.warn({ msg: 'qb_push_payment_failed', clientId, error: msg });
            return null;
        }
    }

    // ─── Body Builders ────────────────────────────────────────────────────────────

    private buildCustomerBody(payload: QbCustomerPayload): Record<string, unknown> {
        return {
            DisplayName: payload.displayName,
            GivenName: payload.firstName,
            FamilyName: payload.lastName,
            CompanyName: payload.companyName,
            PrimaryEmailAddr: payload.email ? { Address: payload.email } : undefined,
            PrimaryPhone: payload.phone ? { FreeFormNumber: payload.phone } : undefined,
            BillAddr: payload.billAddrLine1
                ? {
                    Line1: payload.billAddrLine1,
                    City: payload.billAddrCity,
                    Country: payload.billAddrCountry,
                }
                : undefined,
            Taxable: payload.taxable ?? false,
        };
    }

    private buildInvoiceBody(payload: QbInvoicePayload): Record<string, unknown> {
        return {
            CustomerRef: { value: payload.customerQbId },
            TxnDate: payload.txnDate,
            DueDate: payload.dueDate,
            DocNumber: payload.docNumber,
            CurrencyRef: payload.currencyCode ? { value: payload.currencyCode } : undefined,
            Line: payload.lineItems.map((li, idx) => ({
                Id: String(idx + 1),
                LineNum: idx + 1,
                Description: li.description,
                Amount: li.amount,
                DetailType: 'SalesItemLineDetail',
                SalesItemLineDetail: {
                    Qty: li.quantity ?? 1,
                    UnitPrice: li.unitPrice ?? li.amount,
                    ItemRef: li.itemRef ? { value: li.itemRef } : undefined,
                },
            })),
        };
    }

    // ─── HTTP Helpers ─────────────────────────────────────────────────────────────

    private getBaseUrl(conn: { metadata?: unknown }): string {
        const meta = conn.metadata as Record<string, unknown> | null;
        return meta?.useSandbox ? QB_BASE_URL_SANDBOX : QB_BASE_URL_PROD;
    }

    private async fetchJson(accessToken: string, url: string): Promise<Record<string, unknown>> {
        const res = await fetch(`${url}?minorversion=65`, {
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/json',
            },
        });
        if (!res.ok) throw new Error(`QB GET ${res.status}: ${url}`);
        return res.json() as Promise<Record<string, unknown>>;
    }

    private async postJson(
        accessToken: string,
        url: string,
        body: Record<string, unknown>,
    ): Promise<Record<string, unknown>> {
        let attempt = 0;
        let delayMs = 600;
        for (; ;) {
            const res = await fetch(`${url}?minorversion=65`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                },
                body: JSON.stringify(body),
            });
            const text = await res.text();
            if (res.status === 429 || res.status >= 500) {
                if (attempt >= 3) throw new Error(`QB ${res.status}: ${text.slice(0, 300)}`);
                attempt++;
                await new Promise((r) => setTimeout(r, Math.min(15_000, delayMs)));
                delayMs = Math.min(12_000, delayMs * 2);
                continue;
            }
            if (!res.ok) throw new Error(`QB ${res.status}: ${text.slice(0, 300)}`);
            return JSON.parse(text) as Record<string, unknown>;
        }
    }

    // ─── Bulk Push ────────────────────────────────────────────────────────────────

    async bulkPushCustomers(clientId: string): Promise<{ pushed: number; failed: number; errors: string[] }> {
        const leads = await this.prisma.crmLead.findMany({
            where: { clientId },
            select: { id: true, title: true, firstName: true, lastName: true, email: true, phone: true, companyName: true },
        });
        let pushed = 0;
        let failed = 0;
        const errors: string[] = [];
        for (const lead of leads) {
            const displayName =
                lead.companyName?.trim() ||
                `${lead.firstName ?? ''} ${lead.lastName ?? ''}`.trim() ||
                lead.title;
            if (!displayName) { failed++; continue; }
            try {
                const result = await this.pushCustomer(clientId, {
                    portalId: lead.id,
                    displayName,
                    firstName: lead.firstName ?? undefined,
                    lastName: lead.lastName ?? undefined,
                    email: lead.email ?? undefined,
                    phone: lead.phone ?? undefined,
                    companyName: lead.companyName ?? undefined,
                });
                result ? pushed++ : failed++;
            } catch {
                failed++;
                errors.push(`lead:${lead.id}`);
            }
        }
        return { pushed, failed, errors };
    }
}