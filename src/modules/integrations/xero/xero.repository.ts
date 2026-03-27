import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IntegrationsRepository } from '../integrations.repository';

function extractXeroExternalId(row: Record<string, unknown>): string | null {
  const id =
    row.ContactID ||
    row.AccountID ||
    row.InvoiceID ||
    row.BankTransactionID ||
    row.CreditNoteID ||
    row.PaymentID ||
    row.ItemID;
  return typeof id === 'string' ? id : null;
}

@Injectable()
export class XeroRepository {
  constructor(private readonly integrations: IntegrationsRepository) {}

  findConnection(clientId: string) {
    return this.integrations.findConnectionByClientProvider(clientId, 'XERO');
  }

  upsertSyncedResourcePage(
    clientId: string,
    resourceType: string,
    items: Record<string, unknown>[],
  ): Promise<number> {
    const rows: Array<{ externalId: string; payload: Prisma.InputJsonValue }> =
      [];
    for (const row of items) {
      const externalId = extractXeroExternalId(row);
      if (!externalId) continue;
      rows.push({ externalId, payload: row as Prisma.InputJsonValue });
    }
    return this.integrations.upsertSyncedRows(
      clientId,
      'XERO',
      resourceType,
      rows,
    );
  }
}
