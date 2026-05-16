import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { IntegrationEntityMappingService } from '../integration-entity-mapping.service';
import { MyobRepository } from './myob.repository';

export interface MyobContactPayload {
    portalId: string;
    firstName: string;
    lastName: string;
    email?: string;
    phone?: string;
    companyName?: string;
    isIndividual?: boolean;
    abn?: string;
    notes?: string;
}

export interface MyobInvoiceLineItem {
    description: string;
    unitPrice: number;
    quantity: number;
    accountUid?: string;
    taxCodeUid?: string;
}

export interface MyobInvoicePayload {
    portalId: string;
    customerUid: string;
    lineItems: MyobInvoiceLineItem[];
    date?: string;
    invoiceNumber?: string;
    note?: string;
}

@Injectable()
export class MyobPushService {
    private readonly logger = new Logger(MyobPushService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly tokens: IntegrationTokenService,
        private readonly repo: MyobRepository,
        private readonly syncLog: IntegrationSyncLogService,
        private readonly entityMapping: IntegrationEntityMappingService,
    ) { }

    // ─── Push Contact (Portal360 → MYOB) ─────────────────────────────────────────

    async pushContact(
        clientId: string,
        payload: MyobContactPayload,
    ): Promise<{ myobUid: string } | null> {
        const conn = await this.repo.findConnection(clientId);
        if (!conn) return null;

        const cfUri = await this.getCompanyFileUri(clientId);
        if (!cfUri) { this.logger.warn({ msg: 'myob_push_no_company_file', clientId }); return null; }

        const access = await this.tokens.ensureMyobAccessToken(conn);
        const start = Date.now();

        const existingMapping = await this.entityMapping.findByPortalId(
            clientId, 'MYOB', 'Contact', payload.portalId,
        );

        try {
            let myobUid: string;
            let operation: 'CREATE' | 'UPDATE';

            if (existingMapping?.externalId) {
                myobUid = existingMapping.externalId;
                operation = 'UPDATE';
                const body = this.buildContactBody(payload);
                await this.putJson(access, `${cfUri}/Contact/Customer/${myobUid}`, body);
            } else {
                operation = 'CREATE';
                const body = this.buildContactBody(payload);
                const resp = await this.postJson(access, `${cfUri}/Contact/Customer`, body);
                myobUid = (resp as Record<string, unknown>)?.UID as string
                    ?? (resp as Record<string, unknown>)?.Uid as string;
                if (!myobUid) throw new Error('MYOB did not return a contact UID');
            }

            await this.entityMapping.upsertMapping({
                clientId, provider: 'MYOB',
                portalEntityType: 'Contact', portalEntityId: payload.portalId,
                externalEntityType: 'Customer', externalId: myobUid,
                syncDirection: 'outbound', syncStatus: 'synced',
            });

            await this.syncLog.log({
                clientId, provider: 'MYOB', syncDirection: 'outbound',
                entityType: 'Customer', entityId: myobUid, operation,
                status: 'success', triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });

            return { myobUid };
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await this.syncLog.log({
                clientId, provider: 'MYOB', syncDirection: 'outbound',
                entityType: 'Customer', entityId: payload.portalId, operation: 'CREATE',
                status: 'error', errorMessage: msg, triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });
            await this.entityMapping.markError(clientId, 'MYOB', 'Contact', payload.portalId, { error: msg });
            this.logger.warn({ msg: 'myob_push_contact_failed', clientId, error: msg });
            return null;
        }
    }

    // ─── Push Invoice (Portal360 → MYOB) ─────────────────────────────────────────

    async pushInvoice(
        clientId: string,
        payload: MyobInvoicePayload,
    ): Promise<{ myobUid: string; invoiceNumber?: string } | null> {
        const conn = await this.repo.findConnection(clientId);
        if (!conn) return null;

        const cfUri = await this.getCompanyFileUri(clientId);
        if (!cfUri) return null;

        const access = await this.tokens.ensureMyobAccessToken(conn);
        const start = Date.now();

        const existingMapping = await this.entityMapping.findByPortalId(
            clientId, 'MYOB', 'Invoice', payload.portalId,
        );

        try {
            let myobUid: string;
            let invoiceNumber: string | undefined;
            let operation: 'CREATE' | 'UPDATE';

            if (existingMapping?.externalId) {
                myobUid = existingMapping.externalId;
                operation = 'UPDATE';
                const body = this.buildInvoiceBody(payload);
                await this.putJson(access, `${cfUri}/Sale/Invoice/Service/${myobUid}`, body);
            } else {
                operation = 'CREATE';
                const body = this.buildInvoiceBody(payload);
                const resp = await this.postJson(access, `${cfUri}/Sale/Invoice/Service`, body);
                myobUid = (resp as Record<string, unknown>)?.UID as string
                    ?? (resp as Record<string, unknown>)?.Uid as string;
                invoiceNumber = (resp as Record<string, unknown>)?.Number as string;
                if (!myobUid) throw new Error('MYOB did not return an invoice UID');
            }

            await this.entityMapping.upsertMapping({
                clientId, provider: 'MYOB',
                portalEntityType: 'Invoice', portalEntityId: payload.portalId,
                externalEntityType: 'SaleInvoice', externalId: myobUid,
                syncDirection: 'outbound', syncStatus: 'synced',
            });

            await this.syncLog.log({
                clientId, provider: 'MYOB', syncDirection: 'outbound',
                entityType: 'SaleInvoice', entityId: myobUid, operation,
                status: 'success', triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });

            return { myobUid, invoiceNumber };
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            await this.syncLog.log({
                clientId, provider: 'MYOB', syncDirection: 'outbound',
                entityType: 'SaleInvoice', entityId: payload.portalId, operation: 'CREATE',
                status: 'error', errorMessage: msg, triggeredBy: 'manual',
                requestPayload: payload, durationMs: Date.now() - start,
            });
            this.logger.warn({ msg: 'myob_push_invoice_failed', clientId, error: msg });
            return null;
        }
    }

    // ─── Body Builders ────────────────────────────────────────────────────────────

    private buildContactBody(payload: MyobContactPayload): Record<string, unknown> {
        return {
            FirstName: payload.firstName,
            LastName: payload.lastName,
            CompanyName: payload.companyName ?? `${payload.firstName} ${payload.lastName}`,
            IsIndividual: payload.isIndividual ?? true,
            Addresses: [
                {
                    Type: 'Business',
                    Email: payload.email,
                    Phone1: payload.phone,
                },
            ],
            Notes: payload.notes,
            ABN: payload.abn,
        };
    }

    private buildInvoiceBody(payload: MyobInvoicePayload): Record<string, unknown> {
        return {
            Customer: { UID: payload.customerUid },
            Date: payload.date ?? new Date().toISOString().split('T')[0],
            Number: payload.invoiceNumber,
            Note: payload.note,
            Lines: payload.lineItems.map((li) => ({
                Type: 'Transaction',
                Description: li.description,
                UnitPrice: li.unitPrice,
                Units: li.quantity,
                Account: li.accountUid ? { UID: li.accountUid } : undefined,
                TaxCode: li.taxCodeUid ? { UID: li.taxCodeUid } : undefined,
                Total: li.unitPrice * li.quantity,
            })),
        };
    }

    // ─── HTTP Helpers ─────────────────────────────────────────────────────────────

    private async getCompanyFileUri(clientId: string): Promise<string | null> {
        const rows = await this.repo.findSyncedPage(clientId, 'CompanyFiles', 0, 1);
        const first = rows?.[0]?.payload as Record<string, unknown> | undefined;
        return (first?.Uri as string) ?? null;
    }

    private async postJson(accessToken: string, url: string, body: unknown): Promise<unknown> {
        let attempt = 0, delayMs = 600;
        for (; ;) {
            const res = await fetch(url, {
                method: 'POST',
                headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json', 'x-myobapi-version': 'v2' },
                body: JSON.stringify(body),
            });
            const text = await res.text();
            if (res.status === 429 || res.status >= 500) {
                if (attempt++ >= 3) throw new Error(`MYOB ${res.status}: ${text.slice(0, 200)}`);
                await new Promise((r) => setTimeout(r, Math.min(15_000, delayMs)));
                delayMs = Math.min(12_000, delayMs * 2);
                continue;
            }
            if (!res.ok) throw new Error(`MYOB ${res.status}: ${text.slice(0, 200)}`);
            return text ? JSON.parse(text) : {};
        }
    }

    private async putJson(accessToken: string, url: string, body: unknown): Promise<void> {
        const res = await fetch(url, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json', 'x-myobapi-version': 'v2' },
            body: JSON.stringify(body),
        });
        if (!res.ok) {
            const text = await res.text();
            throw new Error(`MYOB PUT ${res.status}: ${text.slice(0, 200)}`);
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
            const firstName = lead.firstName?.trim() || lead.title.split(' ')[0] || 'Unknown';
            const lastName = lead.lastName?.trim() || lead.title.split(' ').slice(1).join(' ') || '-';
            try {
                const result = await this.pushContact(clientId, {
                    portalId: lead.id,
                    firstName,
                    lastName,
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