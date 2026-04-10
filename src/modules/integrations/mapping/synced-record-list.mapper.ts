import type { IntegrationProvider } from '@prisma/client';
import type { SyncedRecordListSummary } from './integration-mapping.types';
import {
  mapJsonToQuickbooksCustomer,
  mapJsonToQuickbooksInvoice,
} from './quickbooks/quickbooks-entity.mapper';
import { isRecord, nestedRecord, pickNumber, pickString } from './json-guards';
import { xeroContactDisplayName } from './xero/xero-contact.mapper';

function xeroInvoiceSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const contact = nestedRecord(p, 'Contact') ?? nestedRecord(p, 'contact');
  const contactName = contact ? xeroContactDisplayName(contact) : undefined;
  return {
    provider: 'XERO',
    resourceType: 'Invoices',
    externalId,
    label:
      pickString(p, 'InvoiceNumber') ??
      pickString(p, 'invoiceNumber') ??
      externalId,
    sublabel: contactName,
    status: pickString(p, 'Status') ?? pickString(p, 'status'),
    amount: pickNumber(p, 'Total') ?? pickNumber(p, 'total'),
    currency: pickString(p, 'CurrencyCode') ?? pickString(p, 'currencyCode'),
  };
}

function xeroContactSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  return {
    provider: 'XERO',
    resourceType: 'Contacts',
    externalId,
    label: xeroContactDisplayName(p),
    sublabel: pickString(p, 'EmailAddress') ?? pickString(p, 'emailAddress'),
    status: pickString(p, 'ContactStatus') ?? pickString(p, 'contactStatus'),
  };
}

function xeroPmJobSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const name =
    pickString(p, 'Name') ?? pickString(p, 'name') ?? 'Job';
  const num =
    pickString(p, 'JobNumber') ??
    pickString(p, 'Number') ??
    pickString(p, 'jobNumber');
  return {
    provider: 'XERO',
    resourceType: 'PM_Jobs',
    externalId,
    label: num ? `${num} — ${name}` : name,
    sublabel:
      pickString(p, 'ClientName') ??
      pickString(p, 'Client') ??
      pickString(p, 'clientName'),
    status: pickString(p, 'State') ?? pickString(p, 'Status') ?? pickString(p, 'state'),
  };
}

function xeroPmClientSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const name =
    pickString(p, 'Name') ??
    pickString(p, 'CompanyName') ??
    pickString(p, 'name') ??
    'Client';
  return {
    provider: 'XERO',
    resourceType: 'PM_Clients',
    externalId,
    label: name,
    sublabel: pickString(p, 'Email') ?? pickString(p, 'email'),
    status: pickString(p, 'Status') ?? pickString(p, 'ClientStatus'),
  };
}

function xeroPmStaffSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const name =
    [pickString(p, 'FirstName'), pickString(p, 'LastName')]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    pickString(p, 'Name') ||
    pickString(p, 'name') ||
    'Staff';
  return {
    provider: 'XERO',
    resourceType: 'PM_Staff',
    externalId,
    label: name,
    sublabel: pickString(p, 'Email') ?? pickString(p, 'email'),
    status: pickString(p, 'Status'),
  };
}

function xeroPmTaskSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const name = pickString(p, 'Name') ?? pickString(p, 'name') ?? 'Task';
  return {
    provider: 'XERO',
    resourceType: 'PM_Tasks',
    externalId,
    label: name,
    sublabel: pickString(p, 'Description') ?? pickString(p, 'description'),
    status: pickString(p, 'Status'),
  };
}

function xeroPmTimeSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const jobNode = nestedRecord(p, 'Job');
  const job =
    pickString(p, 'Job') ??
    (jobNode ? pickString(jobNode, 'Name') : undefined);
  const start = pickString(p, 'Start') ?? pickString(p, 'Date');
  return {
    provider: 'XERO',
    resourceType: 'PM_Time',
    externalId,
    label: job ?? start ?? externalId,
    sublabel: [start, pickString(p, 'Hours')].filter(Boolean).join(' · '),
    status: pickString(p, 'Status'),
  };
}

function xeroAccountSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const code = pickString(p, 'Code') ?? pickString(p, 'code');
  const name = pickString(p, 'Name') ?? pickString(p, 'name') ?? 'Account';
  return {
    provider: 'XERO',
    resourceType: 'Accounts',
    externalId,
    label: code ? `${code} — ${name}` : name,
    sublabel: pickString(p, 'Type') ?? pickString(p, 'type'),
  };
}

function xeroGenericSummary(
  resourceType: string,
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const label =
    pickString(p, 'Name') ||
    pickString(p, 'name') ||
    pickString(p, 'Description') ||
    pickString(p, 'description') ||
    pickString(p, 'ContactID') ||
    pickString(p, 'contactID') ||
    pickString(p, 'InvoiceNumber') ||
    pickString(p, 'invoiceNumber') ||
    externalId;
  return {
    provider: 'XERO',
    resourceType,
    externalId,
    label,
    status: pickString(p, 'Status') ?? pickString(p, 'status'),
    amount: pickNumber(p, 'Total') ?? pickNumber(p, 'total'),
    currency: pickString(p, 'CurrencyCode') ?? pickString(p, 'currencyCode'),
  };
}

function myobPartySummary(
  resourceType: 'Contact_Customer' | 'Contact_Supplier',
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const company = pickString(p, 'CompanyName');
  const person = [pickString(p, 'FirstName'), pickString(p, 'LastName')]
    .filter(Boolean)
    .join(' ')
    .trim();
  const label = company || person || pickString(p, 'DisplayID') || externalId;
  return {
    provider: 'MYOB',
    resourceType,
    externalId,
    label,
    sublabel: company && person ? person : undefined,
    status:
      p.IsActive === true || pickString(p, 'IsActive') === 'True'
        ? 'Active'
        : undefined,
  };
}

function quickbooksCompanyInfoSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const name =
    pickString(p, 'CompanyName') || pickString(p, 'LegalName') || externalId;
  return {
    provider: 'QUICKBOOKS',
    resourceType: 'CompanyInfo',
    externalId,
    label: name,
    sublabel: pickString(p, 'Country'),
  };
}

function quickbooksCustomerListSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const m = mapJsonToQuickbooksCustomer(p, externalId);
  if (!m) {
    return {
      provider: 'QUICKBOOKS',
      resourceType: 'Customer',
      externalId,
      label: externalId,
    };
  }
  return {
    provider: 'QUICKBOOKS',
    resourceType: 'Customer',
    externalId,
    label:
      m.displayName ||
      m.companyName ||
      m.givenName ||
      m.familyName ||
      externalId,
    sublabel: m.email,
    status: m.active === false ? 'Inactive' : 'Active',
    amount: m.balance,
  };
}

function quickbooksInvoiceListSummary(
  externalId: string,
  p: Record<string, unknown>,
): SyncedRecordListSummary {
  const m = mapJsonToQuickbooksInvoice(p, externalId);
  if (!m) {
    return {
      provider: 'QUICKBOOKS',
      resourceType: 'Invoice',
      externalId,
      label: externalId,
    };
  }
  return {
    provider: 'QUICKBOOKS',
    resourceType: 'Invoice',
    externalId,
    label: m.docNumber ?? externalId,
    sublabel: m.customerName,
    status: m.balance === 0 && m.totalAmt !== undefined ? 'Paid' : undefined,
    amount: m.totalAmt,
    currency: m.currencyRef,
  };
}

/**
 * Maps a stored JSON payload to a stable list summary for UI.
 * Unknown shapes still return a minimal summary (never throws).
 */
export function mapSyncedPayloadToListSummary(
  provider: IntegrationProvider,
  resourceType: string,
  externalId: string,
  payload: unknown,
): SyncedRecordListSummary {
  const rt = resourceType.trim();
  if (!isRecord(payload)) {
    return { provider, resourceType: rt, externalId, label: externalId };
  }
  const p = payload;

  if (provider === 'XERO') {
    if (rt === 'Invoices') return xeroInvoiceSummary(externalId, p);
    if (rt === 'Contacts') return xeroContactSummary(externalId, p);
    if (rt === 'Accounts') return xeroAccountSummary(externalId, p);
    if (rt === 'PM_Jobs') return xeroPmJobSummary(externalId, p);
    if (rt === 'PM_Clients') return xeroPmClientSummary(externalId, p);
    if (rt === 'PM_Staff') return xeroPmStaffSummary(externalId, p);
    if (rt === 'PM_Tasks') return xeroPmTaskSummary(externalId, p);
    if (rt === 'PM_Time') return xeroPmTimeSummary(externalId, p);
    return xeroGenericSummary(rt, externalId, p);
  }

  if (provider === 'MYOB') {
    if (rt === 'Contact_Customer')
      return myobPartySummary('Contact_Customer', externalId, p);
    if (rt === 'Contact_Supplier')
      return myobPartySummary('Contact_Supplier', externalId, p);
  }

  if (provider === 'QUICKBOOKS') {
    if (rt === 'CompanyInfo')
      return quickbooksCompanyInfoSummary(externalId, p);
    if (rt === 'Customer') return quickbooksCustomerListSummary(externalId, p);
    if (rt === 'Invoice') return quickbooksInvoiceListSummary(externalId, p);
  }

  const label =
    pickString(p, 'Name') ||
    pickString(p, 'CompanyName') ||
    pickString(p, 'DisplayName') ||
    pickString(p, 'InvoiceNumber') ||
    externalId;
  return {
    provider,
    resourceType: rt,
    externalId,
    label,
    status: pickString(p, 'Status'),
    amount: pickNumber(p, 'Total') ?? pickNumber(p, 'TotalAmt'),
    currency: pickString(p, 'CurrencyCode'),
  };
}
