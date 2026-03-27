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
  const contactBlock = nestedRecord(p, 'Contact');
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
    invoiceId: pickString(p, 'InvoiceID') ?? externalId,
    invoiceNumber: pickString(p, 'InvoiceNumber'),
    status: pickString(p, 'Status'),
    type: pickString(p, 'Type'),
    total: pickNumber(p, 'Total'),
    amountDue: pickNumber(p, 'AmountDue'),
    subTotal: pickNumber(p, 'SubTotal'),
    totalTax: pickNumber(p, 'TotalTax'),
    currencyCode: pickString(p, 'CurrencyCode'),
    date: pickString(p, 'Date'),
    dueDate: pickString(p, 'DueDate'),
    reference: pickString(p, 'Reference'),
    contact,
  };
}
