import { isRecord, nestedRecord, pickNumber, pickString } from '../json-guards';

export type QuickbooksCompanyInfoMapped = {
  realmId: string;
  companyName?: string;
  legalName?: string;
  country?: string;
  email?: string;
  phone?: string;
};

export type QuickbooksCustomerMapped = {
  id: string;
  displayName?: string;
  companyName?: string;
  givenName?: string;
  familyName?: string;
  email?: string;
  active?: boolean;
  balance?: number;
};

export type QuickbooksInvoiceMapped = {
  id: string;
  docNumber?: string;
  txnDate?: string;
  dueDate?: string;
  totalAmt?: number;
  balance?: number;
  currencyRef?: string;
  customerId?: string;
  customerName?: string;
};

export function mapJsonToQuickbooksCompanyInfo(
  payload: unknown,
  realmId: string,
): QuickbooksCompanyInfoMapped | null {
  if (!isRecord(payload)) return null;
  const p = payload;
  const emailFromAddr = pickString(nestedRecord(p, 'Email') ?? {}, 'Address');
  return {
    realmId,
    companyName: pickString(p, 'CompanyName'),
    legalName: pickString(p, 'LegalName'),
    country: pickString(p, 'Country'),
    email: pickString(p, 'Email') || emailFromAddr,
    phone: pickString(p, 'Phone'),
  };
}

function emailFromQb(p: Record<string, unknown>): string | undefined {
  const pe = nestedRecord(p, 'PrimaryEmailAddr');
  return pe ? pickString(pe, 'Address') : undefined;
}

export function mapJsonToQuickbooksCustomer(
  payload: unknown,
  externalId: string,
): QuickbooksCustomerMapped | null {
  if (!isRecord(payload)) return null;
  const p = payload;
  const id = pickString(p, 'Id') ?? externalId;
  return {
    id,
    displayName: pickString(p, 'DisplayName'),
    companyName: pickString(p, 'CompanyName'),
    givenName: pickString(p, 'GivenName'),
    familyName: pickString(p, 'FamilyName'),
    email: emailFromQb(p),
    active: p.Active === true || p.Active === 'true',
    balance: pickNumber(p, 'Balance'),
  };
}

function customerRef(p: Record<string, unknown>): {
  id?: string;
  name?: string;
} {
  const ref = nestedRecord(p, 'CustomerRef');
  if (!ref) return {};
  return { id: pickString(ref, 'value'), name: pickString(ref, 'name') };
}

export function mapJsonToQuickbooksInvoice(
  payload: unknown,
  externalId: string,
): QuickbooksInvoiceMapped | null {
  if (!isRecord(payload)) return null;
  const p = payload;
  const id = pickString(p, 'Id') ?? externalId;
  const cref = customerRef(p);
  const cur = nestedRecord(p, 'CurrencyRef');
  return {
    id,
    docNumber: pickString(p, 'DocNumber'),
    txnDate: pickString(p, 'TxnDate'),
    dueDate: pickString(p, 'DueDate'),
    totalAmt: pickNumber(p, 'TotalAmt'),
    balance: pickNumber(p, 'Balance'),
    currencyRef: cur ? pickString(cur, 'value') : undefined,
    customerId: cref.id,
    customerName: cref.name,
  };
}
