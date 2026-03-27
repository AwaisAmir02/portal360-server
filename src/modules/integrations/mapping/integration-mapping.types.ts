import type { IntegrationProvider } from '@prisma/client';

/**
 * Contracts for mapping external accounting payloads → Portal360 views.
 * Persisted sync data remains in SyncedExternalRecord; these types shape API/read models.
 *
 * Prefer importing typed mappers from `./xero/xero-invoice.mapper`, `./xero/xero-contact.mapper`, etc.
 */

/** @deprecated Use {@link XeroInvoiceMapped} from `./xero/xero-invoice.mapper`. */
export type XeroInvoiceView = {
  source: 'XERO';
  externalId: string;
  invoiceNumber?: string;
  status?: string;
  total?: number;
  currency?: string;
  contactName?: string;
  rawRef: string;
};

/** @deprecated Use {@link MyobCustomerMapped} from `./myob/myob-customer.mapper`. */
export type MyobContactCustomerView = {
  source: 'MYOB';
  externalId: string;
  displayName?: string;
  rawRef: string;
};

/** One-line summary for GET /integrations/synced-data rows (stable for UI lists). */
export type SyncedRecordListSummary = {
  provider: IntegrationProvider;
  resourceType: string;
  externalId: string;
  label: string;
  sublabel?: string;
  status?: string;
  amount?: number;
  currency?: string;
};
