/**
 * Central Xero OAuth scope resolution.
 * Set XERO_SCOPES to override entirely.
 * Set XERO_INCLUDE_PM_SCOPES=true to append Practice Manager scopes.
 * Set XERO_INCLUDE_WRITE_SCOPES=false to strip write scopes (read-only mode).
 *
 * Scope justification (required for Xero Marketplace certification):
 *
 * openid / email / profile   — Sign In with Xero user identification
 * offline_access             — Enables refresh tokens for long-lived connections
 *
 * accounting.contacts.read   — Sync: Contacts, ContactGroups (inbound)
 * accounting.contacts        — Push: create/update Contacts in Xero (outbound)
 *
 * accounting.transactions.read — Sync: Invoices, BankTransactions, Payments,
 *                                CreditNotes, Overpayments, Prepayments,
 *                                LinkedTransactions, BatchPayments,
 *                                ManualJournals, Quotes, RepeatingInvoices
 * accounting.transactions      — Push: create/update Invoices, record Payments (outbound)
 *
 * accounting.settings.read   — Sync: Accounts, Items, Organisation, TaxRates,
 *                              Users, TrackingCategories, Currencies, Employees
 *
 * accounting.reports.read    — Sync: BalanceSheet, ProfitAndLoss, TrialBalance, Budgets
 *
 * accounting.journals.read   — Sync: Journals
 *
 * Removed scopes (not used, would cause Marketplace rejection):
 *   accounting.attachments.read — Receipts are returned by GET /Receipts which
 *                                 only requires accounting.transactions.read (not attachments)
 *   accounting.settings       — write; Portal360 never modifies Xero settings
 *   accounting.attachments    — write; Portal360 never pushes attachments
 *   assets / assets.read      — Xero Assets module not implemented
 *   projects / projects.read  — Xero Projects module not implemented
 *   payroll.*                 — Xero Payroll module not implemented
 */

// Write scopes are separated so they can be excluded for read-only installs.
const XERO_WRITE_SCOPES = [
  'accounting.contacts',      // Push: create/update Contacts
  'accounting.transactions',  // Push: create/update Invoices, record Payments
];

const XERO_READ_SCOPES = [
  'openid',
  'email',
  'profile',
  'offline_access',
  'accounting.contacts.read',
  'accounting.transactions.read',
  'accounting.settings.read',
  'accounting.reports.read',
  'accounting.journals.read',
];

export const ALL_XERO_ACCOUNTING_SCOPES = [
  ...XERO_READ_SCOPES,
  ...XERO_WRITE_SCOPES,
];

export const PM_READ_SCOPES = [
  'practicemanager.job.read',
  'practicemanager.client.read',
  'practicemanager.staff.read',
  'practicemanager.time.read',
];

export function resolveXeroScopesString(): string {
  const explicit = process.env.XERO_SCOPES?.trim();
  if (explicit) return explicit;

  // Default: include write scopes (push contact/invoice/payment).
  // Set XERO_INCLUDE_WRITE_SCOPES=false for read-only installs.
  const includeWrite = process.env.XERO_INCLUDE_WRITE_SCOPES?.trim() !== 'false';
  const base = includeWrite ? ALL_XERO_ACCOUNTING_SCOPES : XERO_READ_SCOPES;

  const includePm = process.env.XERO_INCLUDE_PM_SCOPES?.trim() === 'true';
  return includePm ? `${base.join(' ')} ${PM_READ_SCOPES.join(' ')}` : base.join(' ');
}

export function resolveXeroScopesArray(): string[] {
  return resolveXeroScopesString()
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Human-readable labels for OAuth consent UI (Xero Marketplace certification). */
export const XERO_SCOPE_LABELS: Record<string, { label: string; purpose: string }> = {
  openid: { label: 'Sign in', purpose: 'Verify your Xero identity when connecting' },
  email: { label: 'Email', purpose: 'Read your Xero account email address' },
  profile: { label: 'Profile', purpose: 'Read your name from your Xero profile' },
  offline_access: {
    label: 'Stay connected',
    purpose: 'Maintain a secure connection so data can sync without signing in again',
  },
  'accounting.contacts.read': {
    label: 'Read contacts',
    purpose: 'Import customers and suppliers from Xero into Portal 360',
  },
  'accounting.contacts': {
    label: 'Manage contacts',
    purpose: 'Create or update contacts in Xero when you push from Portal 360',
  },
  'accounting.transactions.read': {
    label: 'Read transactions',
    purpose: 'Import invoices, payments, and bank activity from Xero',
  },
  'accounting.transactions': {
    label: 'Manage transactions',
    purpose: 'Create invoices and record payments in Xero from Portal 360',
  },
  'accounting.settings.read': {
    label: 'Read settings',
    purpose: 'Import chart of accounts, tax rates, and organisation details',
  },
  'accounting.reports.read': {
    label: 'Read reports',
    purpose: 'Import financial reports for dashboards',
  },
  'accounting.journals.read': {
    label: 'Read journals',
    purpose: 'Import journal entries for reconciliation',
  },
  'practicemanager.job.read': {
    label: 'Read jobs (Practice Manager)',
    purpose: 'Import practice jobs when Practice Manager is enabled',
  },
  'practicemanager.client.read': {
    label: 'Read clients (Practice Manager)',
    purpose: 'Import practice clients when Practice Manager is enabled',
  },
  'practicemanager.staff.read': {
    label: 'Read staff (Practice Manager)',
    purpose: 'Import staff when Practice Manager is enabled',
  },
  'practicemanager.time.read': {
    label: 'Read time (Practice Manager)',
    purpose: 'Import time entries when Practice Manager is enabled',
  },
};

export function getXeroScopeDescriptions(): Array<{
  scope: string;
  label: string;
  purpose: string;
}> {
  return resolveXeroScopesArray().map((scope) => ({
    scope,
    label: XERO_SCOPE_LABELS[scope]?.label ?? scope,
    purpose:
      XERO_SCOPE_LABELS[scope]?.purpose ??
      'Access data in Xero required for Portal 360 accounting features',
  }));
}

export const XERO_RESOURCES_CONFIG: Array<{
  resource: string;
  scopes: string[];
  frequency: 'MIN_30' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
}> = [
  // MIN_30 – critical real-time data
  { resource: 'Contacts', scopes: ['accounting.contacts.read'], frequency: 'MIN_30' },
  { resource: 'Invoices', scopes: ['accounting.transactions.read'], frequency: 'MIN_30' },
  { resource: 'Organisation', scopes: ['accounting.settings.read'], frequency: 'MIN_30' },

  // DAILY
  { resource: 'BankTransactions', scopes: ['accounting.transactions.read'], frequency: 'DAILY' },
  { resource: 'Payments', scopes: ['accounting.transactions.read'], frequency: 'DAILY' },
  { resource: 'Receipts', scopes: ['accounting.transactions.read'], frequency: 'DAILY' },
  { resource: 'CreditNotes', scopes: ['accounting.transactions.read'], frequency: 'DAILY' },
  { resource: 'Overpayments', scopes: ['accounting.transactions.read'], frequency: 'DAILY' },
  { resource: 'Prepayments', scopes: ['accounting.transactions.read'], frequency: 'DAILY' },
  { resource: 'Journals', scopes: ['accounting.journals.read'], frequency: 'DAILY' },
  { resource: 'LinkedTransactions', scopes: ['accounting.transactions.read'], frequency: 'DAILY' },

  // WEEKLY
  { resource: 'BatchPayments', scopes: ['accounting.transactions.read'], frequency: 'WEEKLY' },
  { resource: 'Items', scopes: ['accounting.settings.read'], frequency: 'WEEKLY' },
  { resource: 'ManualJournals', scopes: ['accounting.transactions.read'], frequency: 'WEEKLY' },
  { resource: 'Quotes', scopes: ['accounting.transactions.read'], frequency: 'WEEKLY' },

  // MONTHLY
  { resource: 'Accounts', scopes: ['accounting.settings.read'], frequency: 'MONTHLY' },
  { resource: 'Budgets', scopes: ['accounting.reports.read'], frequency: 'MONTHLY' },
  { resource: 'ContactGroups', scopes: ['accounting.contacts.read'], frequency: 'MONTHLY' },
  { resource: 'Employees', scopes: ['accounting.settings.read'], frequency: 'MONTHLY' },
  { resource: 'RepeatingInvoices', scopes: ['accounting.transactions.read'], frequency: 'MONTHLY' },
  { resource: 'Reports/BalanceSheet', scopes: ['accounting.reports.read'], frequency: 'MONTHLY' },
  { resource: 'Reports/ProfitAndLoss', scopes: ['accounting.reports.read'], frequency: 'MONTHLY' },
  { resource: 'Reports/TrialBalance', scopes: ['accounting.reports.read'], frequency: 'MONTHLY' },
  { resource: 'TaxRates', scopes: ['accounting.settings.read'], frequency: 'MONTHLY' },
  { resource: 'Users', scopes: ['accounting.settings.read'], frequency: 'MONTHLY' },
  { resource: 'TrackingCategories', scopes: ['accounting.settings.read'], frequency: 'MONTHLY' },

  // YEARLY
  { resource: 'Currencies', scopes: ['accounting.settings.read'], frequency: 'YEARLY' },
];

export const XERO_RESOURCE_FREQUENCY: Record<string, string[]> = {
  MIN_30: ['Contacts', 'Invoices', 'Organisation'],
  DAILY: [
    'BankTransactions',
    'Payments',
    'Receipts',
    'CreditNotes',
    'Overpayments',
    'Prepayments',
    'Journals',
    'LinkedTransactions',
  ],
  WEEKLY: ['BatchPayments', 'Items', 'ManualJournals', 'Quotes'],
  MONTHLY: [
    'Accounts',
    'Budgets',
    'ContactGroups',
    'Employees',
    'RepeatingInvoices',
    'Reports/BalanceSheet',
    'Reports/ProfitAndLoss',
    'Reports/TrialBalance',
    'TaxRates',
    'Users',
    'TrackingCategories',
  ],
  YEARLY: ['Currencies'],
};
