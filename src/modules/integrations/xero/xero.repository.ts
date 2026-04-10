import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IntegrationsRepository } from '../integrations.repository';

/**
 * xero-node deserializes JSON to camelCase (`contactID`). Raw Xero API uses PascalCase (`ContactID`).
 * Support both or every row is skipped and sync reports `totalUpserts: 0`.
 */
function extractXeroExternalId(row: Record<string, unknown>): string | null {
  const candidates = [
    row._pmId,
    row.contactID,
    row.ContactID,
    row.accountID,
    row.AccountID,
    row.invoiceID,
    row.InvoiceID,
    row.bankTransactionID,
    row.BankTransactionID,
    row.creditNoteID,
    row.CreditNoteID,
    row.paymentID,
    row.PaymentID,
    row.itemID,
    row.ItemID,
    row.UUID,
    row.Uuid,
    row.uuid,
  ];
  for (const id of candidates) {
    if (typeof id === 'string' && id.trim()) return id.trim();
  }
  return null;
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
