import { isRecord, nestedRecord, pickNumber, pickString } from '../json-guards';
import {
  mapNestedXeroContactRef,
  xeroContactDisplayName,
} from './xero-contact.mapper';

export type XeroInvoiceMapped = {
  invoiceId: string;
  invoiceNumber?: string;
  status?: string;
  type?: string;
  total?: number;
  amountDue?: number;
  subTotal?: number;
  totalTax?: number;
  currencyCode?: string;
  date?: string;
  dueDate?: string;
  reference?: string;
  contact?: { contactId?: string; name?: string; email?: string };
};

export function mapJsonToXeroInvoiceMapped(
  payload: unknown,
  externalId: string,
): XeroInvoiceMapped | null {
  if (!isRecord(payload)) return null;
  const p = payload;
  const contactBlock = nestedRecord(p, 'Contact') ?? nestedRecord(p, 'contact');
  const contactName = contactBlock
    ? xeroContactDisplayName(contactBlock)
    : undefined;
  const contactRef = contactBlock
    ? mapNestedXeroContactRef(contactBlock)
    : undefined;
  const contact =
    contactRef || contactName
      ? {
          contactId: contactRef?.contactId,
          name: contactRef?.name ?? contactName,
          email: contactRef?.email,
        }
      : undefined;

  return {
    invoiceId: pickString(p, 'InvoiceID') ?? pickString(p, 'invoiceID') ?? externalId,
    invoiceNumber: pickString(p, 'InvoiceNumber') ?? pickString(p, 'invoiceNumber'),
    status: pickString(p, 'Status') ?? pickString(p, 'status'),
    type: pickString(p, 'Type') ?? pickString(p, 'type'),
    total: pickNumber(p, 'Total') ?? pickNumber(p, 'total'),
    amountDue: pickNumber(p, 'AmountDue') ?? pickNumber(p, 'amountDue'),
    subTotal: pickNumber(p, 'SubTotal') ?? pickNumber(p, 'subTotal'),
    totalTax: pickNumber(p, 'TotalTax') ?? pickNumber(p, 'totalTax'),
    currencyCode: pickString(p, 'CurrencyCode') ?? pickString(p, 'currencyCode'),
    date: pickString(p, 'Date') ?? pickString(p, 'date'),
    dueDate: pickString(p, 'DueDate') ?? pickString(p, 'dueDate'),
    reference: pickString(p, 'Reference') ?? pickString(p, 'reference'),
    contact,
  };
}
