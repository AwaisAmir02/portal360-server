import type { IntegrationProvider } from '@prisma/client';
import type {
  QuickbooksCompanyInfoMapped,
  QuickbooksCustomerMapped,
  QuickbooksInvoiceMapped,
} from './quickbooks/quickbooks-entity.mapper';
import {
  mapJsonToQuickbooksCompanyInfo,
  mapJsonToQuickbooksCustomer,
  mapJsonToQuickbooksInvoice,
} from './quickbooks/quickbooks-entity.mapper';
import type { MyobCustomerMapped } from './myob/myob-customer.mapper';
import { mapJsonToMyobCustomerMapped } from './myob/myob-customer.mapper';
import type { XeroContactMapped } from './xero/xero-contact.mapper';
import { mapJsonToXeroContactMapped } from './xero/xero-contact.mapper';
import type { XeroAccountMapped } from './xero/xero-account.mapper';
import { mapJsonToXeroAccountMapped } from './xero/xero-account.mapper';
import type { XeroInvoiceMapped } from './xero/xero-invoice.mapper';
import { mapJsonToXeroInvoiceMapped } from './xero/xero-invoice.mapper';

export type IntegrationRecordDetail =
  | { kind: 'xero_invoice'; xeroInvoice: XeroInvoiceMapped }
  | { kind: 'xero_contact'; xeroContact: XeroContactMapped }
  | { kind: 'xero_account'; xeroAccount: XeroAccountMapped }
  | { kind: 'myob_customer'; myobCustomer: MyobCustomerMapped }
  | { kind: 'myob_supplier'; myobSupplier: MyobCustomerMapped }
  | {
      kind: 'quickbooks_company';
      quickbooksCompany: QuickbooksCompanyInfoMapped;
    }
  | {
      kind: 'quickbooks_customer';
      quickbooksCustomer: QuickbooksCustomerMapped;
    }
  | { kind: 'quickbooks_invoice'; quickbooksInvoice: QuickbooksInvoiceMapped };

/**
 * Produces a typed view of a synced row when the payload matches the expected provider resource shape.
 */
export function buildIntegrationRecordDetail(
  provider: IntegrationProvider,
  resourceType: string,
  externalId: string,
  payload: unknown,
): IntegrationRecordDetail | undefined {
  const rt = resourceType.trim();

  if (provider === 'XERO') {
    if (rt === 'Invoices') {
      const m = mapJsonToXeroInvoiceMapped(payload, externalId);
      return m ? { kind: 'xero_invoice', xeroInvoice: m } : undefined;
    }
    if (rt === 'Contacts') {
      const m = mapJsonToXeroContactMapped(payload, externalId);
      return m ? { kind: 'xero_contact', xeroContact: m } : undefined;
    }
    if (rt === 'Accounts') {
      const m = mapJsonToXeroAccountMapped(payload, externalId);
      return m ? { kind: 'xero_account', xeroAccount: m } : undefined;
    }
    return undefined;
  }

  if (provider === 'MYOB') {
    if (rt === 'Contact_Customer') {
      const m = mapJsonToMyobCustomerMapped(payload, externalId);
      return m ? { kind: 'myob_customer', myobCustomer: m } : undefined;
    }
    if (rt === 'Contact_Supplier') {
      const m = mapJsonToMyobCustomerMapped(payload, externalId);
      return m ? { kind: 'myob_supplier', myobSupplier: m } : undefined;
    }
    return undefined;
  }

  if (provider === 'QUICKBOOKS') {
    if (rt === 'CompanyInfo') {
      const m = mapJsonToQuickbooksCompanyInfo(payload, externalId);
      return m
        ? { kind: 'quickbooks_company', quickbooksCompany: m }
        : undefined;
    }
    if (rt === 'Customer') {
      const m = mapJsonToQuickbooksCustomer(payload, externalId);
      return m
        ? { kind: 'quickbooks_customer', quickbooksCustomer: m }
        : undefined;
    }
    if (rt === 'Invoice') {
      const m = mapJsonToQuickbooksInvoice(payload, externalId);
      return m
        ? { kind: 'quickbooks_invoice', quickbooksInvoice: m }
        : undefined;
    }
    return undefined;
  }

  return undefined;
}
