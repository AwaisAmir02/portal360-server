/**
 * Central Xero OAuth scope resolution.
 * Set XERO_SCOPES to override entirely.
 * Set XERO_INCLUDE_PM_SCOPES=true to append Practice Manager scopes.
 */

export const ALL_XERO_ACCOUNTING_SCOPES = [
  'openid',
  'email',
  'profile',
  'offline_access',
  'accounting.transactions',
  'accounting.transactions.read',
  'accounting.contacts',
  'accounting.contacts.read',
  'accounting.settings',
  'accounting.settings.read',
  'accounting.reports.read',
  'accounting.journals.read',
  'accounting.attachments',
  'accounting.attachments.read',
  'assets',
  'assets.read',
  'projects',
  'projects.read',
  'payroll.employees',
  'payroll.employees.read',
  'payroll.payruns',
  'payroll.payruns.read',
  'payroll.payslip',
  'payroll.payslip.read',
  'payroll.timesheets',
  'payroll.timesheets.read',
  'payroll.settings',
  'payroll.settings.read',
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
  const includePm = process.env.XERO_INCLUDE_PM_SCOPES?.trim() === 'true';
  const base = ALL_XERO_ACCOUNTING_SCOPES.join(' ');
  return includePm ? `${base} ${PM_READ_SCOPES.join(' ')}` : base;
}

export function resolveXeroScopesArray(): string[] {
  return resolveXeroScopesString()
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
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
  { resource: 'Receipts', scopes: ['accounting.attachments.read'], frequency: 'DAILY' },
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
