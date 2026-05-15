import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IntegrationsRepository } from '../integrations.repository';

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
    row.quoteID,
    row.QuoteID,
    row.batchPaymentID,
    row.BatchPaymentID,
    row.manualJournalID,
    row.ManualJournalID,
    row.journalID,
    row.JournalID,
    row.overpaymentID,
    row.OverpaymentID,
    row.prepaymentID,
    row.PrepaymentID,
    row.receiptID,
    row.ReceiptID,
    row.employeeID,
    row.EmployeeID,
    row.taxRateID,
    row.TaxRateID,
    row.currencyCode,
    row.CurrencyCode,
    row.userID,
    row.UserID,
    row.budgetID,
    row.BudgetID,
    row.reportID,
    row.ReportID,
    row.taxType,
    row.TaxType,
    row.code,
    row.Code,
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
    return this.integrations.upsertSyncedRows(clientId, 'XERO', resourceType, rows);
  }

  findSyncedRecordsPage(
    clientId: string,
    resourceType: string,
    skip: number,
    take: number,
  ) {
    return this.integrations.findSyncedRecordsPage(clientId, 'XERO', resourceType, skip, take);
  }

  findSyncedRecordsAll(clientId: string, resourceType: string) {
    return this.integrations.findSyncedRecordsAll(clientId, 'XERO', resourceType);
  }

  updateLastSync(clientId: string) {
    return this.integrations.updateManyLastSync(clientId, 'XERO', { lastSyncAt: new Date() });
  }
}
