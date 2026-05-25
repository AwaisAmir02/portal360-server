/**
 * Catalog synced from legacy CMS / Mongo-style export → Prisma `Plan` rows.
 * Stripe IDs live under `limits.stripe` for checkout wiring if you extend billing.
 */
export type CatalogSeedPlan = {
  code: string;
  name: string;
  description: string | null;
  monthlyPrice: number;
  annualPrice: number;
  launchPriceMonthly: number;
  launchPriceAnnual: number;
  discountPercentage: number;
  billingInterval: string;
  limits: Record<string, unknown>;
  featuresJson: Record<string, unknown>;
};

function featVal(
  rows: Array<{ name: string; value: string }>,
  name: string,
): string {
  return rows.find((f) => f.name === name)?.value ?? '';
}

function toLimitsFromFeatures(
  features: Array<{ name: string; displayName: string; category: string; value: string }>,
  extra: Record<string, unknown>,
): Record<string, unknown> {
  const g = (n: string) => featVal(features, n);
  return {
    users: g('maxUsers'),
    clients: g('maxClients'),
    clientsWithPortalAccess: g('maxClientsWithPortalAccess'),
    contacts: g('maxContacts'),
    mailboxes: g('maxMailboxes'),
    workspaces: g('maxWorkspaces'),
    worksheets: g('maxWorksheets'),
    storageGB: g('maxStorageGB'),
    aiCredits: g('aiCredits'),
    xeroFiles: g('xeroCompanyFiles'),
    maxESignDocuments: g('maxESignDocuments') || undefined,
    catalogFeatures: features,
    ...extra,
  };
}

function toFeaturesJson(
  features: Array<{ name: string; value: string }>,
): Record<string, unknown> {
  const g = (n: string) => featVal(features, n);
  return {
    CRM: g('canUseCRM') || 'No',
    TaskWorkflowManagement: g('canUseTaskWorkflow'),
    ConsolidatedReporting: g('canUseConsolidatedReporting'),
    EntityManager: g('canUseEntityManager'),
    MobileAppClientPortal: g('canUseMobileApp'),
    FileCentre: g('canUseFileCentre'),
    Signatures: g('canUseSignatures'),
    Integrations: g('canUseIntegrations'),
  };
}

const discoveryFeatures = [
  { name: 'maxUsers', displayName: 'Maximum Users', category: 'resources', value: '1' },
  { name: 'maxClients', displayName: 'Maximum Clients', category: 'resources', value: '50' },
  { name: 'maxClientsWithPortalAccess', displayName: 'Clients with Portal Access', category: 'resources', value: '5' },
  { name: 'maxContacts', displayName: 'Maximum Contacts', category: 'resources', value: '250' },
  { name: 'maxMailboxes', displayName: 'Mailboxes - M365/Gworkspace', category: 'resources', value: '0' },
  { name: 'maxWorkspaces', displayName: 'Maximum Workspaces', category: 'resources', value: '1' },
  { name: 'maxWorksheets', displayName: 'Maximum Worksheets', category: 'resources', value: '5' },
  { name: 'maxStorageGB', displayName: 'Storage Limit (GB)', category: 'storage', value: '1' },
  { name: 'aiCredits', displayName: 'AI Credits', category: 'features', value: '0' },
  { name: 'xeroCompanyFiles', displayName: 'Xero Company Files', category: 'integrations', value: '1' },
  { name: 'canUseCRM', displayName: 'CRM', category: 'features', value: 'Yes' },
  { name: 'canUseTaskWorkflow', displayName: 'Task & Workflow Management', category: 'features', value: 'Yes' },
  { name: 'canUseConsolidatedReporting', displayName: 'Consolidated Reporting', category: 'features', value: 'No' },
  { name: 'canUseEntityManager', displayName: 'Entity Manager', category: 'features', value: 'Yes' },
  { name: 'canUseMobileApp', displayName: 'Mobile App for Client Portal', category: 'features', value: 'Yes' },
  { name: 'canUseFileCentre', displayName: 'File Centre', category: 'features', value: 'Yes' },
  { name: 'canUseSignatures', displayName: 'Signatures', category: 'features', value: 'Coming Soon' },
  { name: 'canUseIntegrations', displayName: 'Integrations', category: 'integrations', value: 'Xero Only' },
] as const;

const starterMonthlyFeatures = [
  { name: 'maxUsers', displayName: 'Maximum Users', category: 'resources', value: '5' },
  { name: 'maxClients', displayName: 'Maximum Clients', category: 'resources', value: 'unlimited' },
  { name: 'maxClientsWithPortalAccess', displayName: 'Clients with Portal Access', category: 'resources', value: '25' },
  { name: 'maxContacts', displayName: 'Maximum Contacts', category: 'resources', value: '1000' },
  { name: 'maxMailboxes', displayName: 'Mailboxes - M365/Gworkspace', category: 'resources', value: '1' },
  { name: 'maxWorkspaces', displayName: 'Maximum Workspaces', category: 'resources', value: '25' },
  { name: 'maxWorksheets', displayName: 'Maximum Worksheets', category: 'resources', value: '5' },
  { name: 'maxStorageGB', displayName: 'Storage Limit (GB)', category: 'storage', value: '5' },
  { name: 'aiCredits', displayName: 'AI Credits', category: 'features', value: '5000' },
  { name: 'xeroCompanyFiles', displayName: 'Xero Company Files', category: 'integrations', value: '5' },
  { name: 'canUseCRM', displayName: 'CRM', category: 'features', value: 'Yes' },
  { name: 'canUseTaskWorkflow', displayName: 'Task & Workflow Management', category: 'features', value: 'Yes' },
  { name: 'canUseConsolidatedReporting', displayName: 'Consolidated Reporting', category: 'features', value: 'Yes' },
  { name: 'canUseEntityManager', displayName: 'Entity Manager', category: 'features', value: 'Yes' },
  { name: 'canUseMobileApp', displayName: 'Mobile App for Client Portal', category: 'features', value: 'Yes' },
  { name: 'canUseFileCentre', displayName: 'File Centre', category: 'features', value: 'Yes' },
  { name: 'canUseSignatures', displayName: 'Signatures', category: 'features', value: 'Coming Soon' },
  { name: 'canUseIntegrations', displayName: 'Integrations', category: 'integrations', value: 'All' },
] as const;

const professionalMonthlyFeatures = [
  { name: 'maxUsers', displayName: 'Maximum Users', category: 'resources', value: '25' },
  { name: 'maxClients', displayName: 'Maximum Clients', category: 'resources', value: 'unlimited' },
  { name: 'maxClientsWithPortalAccess', displayName: 'Clients with Portal Access', category: 'resources', value: '100' },
  { name: 'maxContacts', displayName: 'Maximum Contacts', category: 'resources', value: '2000' },
  { name: 'maxMailboxes', displayName: 'Mailboxes - M365/Gworkspace', category: 'resources', value: '2' },
  { name: 'maxWorkspaces', displayName: 'Maximum Workspaces', category: 'resources', value: 'unlimited' },
  { name: 'maxWorksheets', displayName: 'Maximum Worksheets', category: 'resources', value: '5' },
  { name: 'maxStorageGB', displayName: 'Storage Limit (GB)', category: 'storage', value: '15' },
  { name: 'aiCredits', displayName: 'AI Credits', category: 'features', value: '15000' },
  { name: 'xeroCompanyFiles', displayName: 'Xero Company Files', category: 'integrations', value: '25' },
  { name: 'canUseCRM', displayName: 'CRM', category: 'features', value: 'Yes' },
  { name: 'canUseTaskWorkflow', displayName: 'Task & Workflow Management', category: 'features', value: 'Yes' },
  { name: 'canUseConsolidatedReporting', displayName: 'Consolidated Reporting', category: 'features', value: 'Yes' },
  { name: 'canUseEntityManager', displayName: 'Entity Manager', category: 'features', value: 'Yes' },
  { name: 'canUseMobileApp', displayName: 'Mobile App for Client Portal', category: 'features', value: 'Yes' },
  { name: 'canUseFileCentre', displayName: 'File Centre', category: 'features', value: 'Yes' },
  { name: 'canUseSignatures', displayName: 'Signatures', category: 'features', value: 'Coming Soon' },
  { name: 'canUseIntegrations', displayName: 'Integrations', category: 'integrations', value: 'All' },
] as const;

const advancedMonthlyFeatures = [
  { name: 'maxUsers', displayName: 'Maximum Users', category: 'resources', value: 'unlimited' },
  { name: 'maxClients', displayName: 'Maximum Clients', category: 'resources', value: 'unlimited' },
  { name: 'maxClientsWithPortalAccess', displayName: 'Clients with Portal Access', category: 'resources', value: '500' },
  { name: 'maxContacts', displayName: 'Maximum Contacts', category: 'resources', value: '3000' },
  { name: 'maxMailboxes', displayName: 'Mailboxes - M365/Gworkspace', category: 'resources', value: 'unlimited' },
  { name: 'maxWorkspaces', displayName: 'Maximum Workspaces', category: 'resources', value: 'unlimited' },
  { name: 'maxWorksheets', displayName: 'Maximum Worksheets', category: 'resources', value: 'unlimited' },
  { name: 'maxStorageGB', displayName: 'Storage Limit (GB)', category: 'storage', value: '20' },
  { name: 'aiCredits', displayName: 'AI Credits', category: 'features', value: '30000' },
  { name: 'xeroCompanyFiles', displayName: 'Xero Company Files', category: 'integrations', value: '50' },
  { name: 'canUseCRM', displayName: 'CRM', category: 'features', value: 'Yes' },
  { name: 'canUseTaskWorkflow', displayName: 'Task & Workflow Management', category: 'features', value: 'Yes' },
  { name: 'canUseConsolidatedReporting', displayName: 'Consolidated Reporting', category: 'features', value: 'Yes' },
  { name: 'canUseEntityManager', displayName: 'Entity Manager', category: 'features', value: 'Yes' },
  { name: 'canUseMobileApp', displayName: 'Mobile App for Client Portal', category: 'features', value: 'Yes' },
  { name: 'canUseFileCentre', displayName: 'File Centre', category: 'features', value: 'Yes' },
  { name: 'canUseSignatures', displayName: 'Signatures', category: 'features', value: 'Coming Soon' },
  { name: 'canUseIntegrations', displayName: 'Integrations', category: 'integrations', value: 'All' },
] as const;

const starterYearlyFeatures = [
  { name: 'maxClients', displayName: 'Maximum Clients', category: 'resources', value: 'unlimited' },
  { name: 'maxClientsWithPortalAccess', displayName: 'Clients with Portal Access', category: 'resources', value: '25' },
  { name: 'maxContacts', displayName: 'Maximum Contacts', category: 'resources', value: '1000' },
  { name: 'maxMailboxes', displayName: 'Mailboxes - M365/Gworkspace', category: 'resources', value: '1' },
  { name: 'maxWorkspaces', displayName: 'Maximum Workspaces', category: 'resources', value: '25' },
  { name: 'maxWorksheets', displayName: 'Maximum Worksheets', category: 'resources', value: '5' },
  { name: 'maxUsers', displayName: 'Maximum Users', category: 'resources', value: '5' },
  { name: 'maxStorageGB', displayName: 'Storage Limit (GB)', category: 'storage', value: '5' },
  { name: 'aiCredits', displayName: 'AI Credits', category: 'features', value: '5000' },
  { name: 'xeroCompanyFiles', displayName: 'Xero Company Files', category: 'integrations', value: '5' },
  { name: 'canUseCRM', displayName: 'CRM', category: 'features', value: 'yes' },
  { name: 'canUseTaskWorkflow', displayName: 'Task & Workflow Management', category: 'features', value: 'yes' },
  { name: 'canUseConsolidatedReporting', displayName: 'Consolidated Reporting', category: 'features', value: 'yes' },
  { name: 'canUseEntityManager', displayName: 'Entity Manager', category: 'features', value: 'yes' },
  { name: 'canUseMobileApp', displayName: 'Mobile App for Client Portal', category: 'features', value: 'yes' },
  { name: 'canUseFileCentre', displayName: 'File Centre', category: 'features', value: 'yes' },
  { name: 'canUseSignatures', displayName: 'Signatures', category: 'features', value: 'coming soon' },
  { name: 'canUseIntegrations', displayName: 'Integrations', category: 'integrations', value: 'all' },
  { name: 'maxESignDocuments', displayName: 'Maximum Signatures', category: 'resources', value: '20' },
] as const;

const professionalYearlyFeatures = [
  { name: 'maxUsers', displayName: 'Maximum Users', category: 'resources', value: '25' },
  { name: 'maxClients', displayName: 'Maximum Clients', category: 'resources', value: 'unlimited' },
  { name: 'maxClientsWithPortalAccess', displayName: 'Clients with Portal Access', category: 'resources', value: '100' },
  { name: 'maxContacts', displayName: 'Maximum Contacts', category: 'resources', value: '2000' },
  { name: 'maxMailboxes', displayName: 'Mailboxes - M365/Gworkspace', category: 'resources', value: '2' },
  { name: 'maxWorkspaces', displayName: 'Maximum Workspaces', category: 'resources', value: 'unlimited' },
  { name: 'maxWorksheets', displayName: 'Maximum Worksheets', category: 'resources', value: '5' },
  { name: 'maxStorageGB', displayName: 'Storage Limit (GB)', category: 'storage', value: '15' },
  { name: 'aiCredits', displayName: 'AI Credits', category: 'features', value: '15000' },
  { name: 'xeroCompanyFiles', displayName: 'Xero Company Files', category: 'integrations', value: '25' },
  { name: 'canUseCRM', displayName: 'CRM', category: 'features', value: 'yes' },
  { name: 'canUseTaskWorkflow', displayName: 'Task & Workflow Management', category: 'features', value: 'yes' },
  { name: 'canUseConsolidatedReporting', displayName: 'Consolidated Reporting', category: 'features', value: 'yes' },
  { name: 'canUseEntityManager', displayName: 'Entity Manager', category: 'features', value: 'yes' },
  { name: 'canUseMobileApp', displayName: 'Mobile App for Client Portal', category: 'features', value: 'yes' },
  { name: 'canUseFileCentre', displayName: 'File Centre', category: 'features', value: 'yes' },
  { name: 'canUseSignatures', displayName: 'Signatures', category: 'features', value: 'coming soon' },
  { name: 'canUseIntegrations', displayName: 'Integrations', category: 'integrations', value: 'all' },
] as const;

const advancedYearlyFeatures = [
  { name: 'maxUsers', displayName: 'Maximum Users', category: 'resources', value: 'unlimited' },
  { name: 'maxClients', displayName: 'Maximum Clients', category: 'resources', value: 'unlimited' },
  { name: 'maxClientsWithPortalAccess', displayName: 'Clients with Portal Access', category: 'resources', value: '500' },
  { name: 'maxContacts', displayName: 'Maximum Contacts', category: 'resources', value: '3000' },
  { name: 'maxMailboxes', displayName: 'Mailboxes - M365/Gworkspace', category: 'resources', value: 'unlimited' },
  { name: 'maxWorkspaces', displayName: 'Maximum Workspaces', category: 'resources', value: 'unlimited' },
  { name: 'maxWorksheets', displayName: 'Maximum Worksheets', category: 'resources', value: 'unlimited' },
  { name: 'maxStorageGB', displayName: 'Storage Limit (GB)', category: 'storage', value: '20' },
  { name: 'aiCredits', displayName: 'AI Credits', category: 'features', value: '30000' },
  { name: 'xeroCompanyFiles', displayName: 'Xero Company Files', category: 'integrations', value: '50' },
  { name: 'canUseCRM', displayName: 'CRM', category: 'features', value: 'yes' },
  { name: 'canUseTaskWorkflow', displayName: 'Task & Workflow Management', category: 'features', value: 'yes' },
  { name: 'canUseConsolidatedReporting', displayName: 'Consolidated Reporting', category: 'features', value: 'yes' },
  { name: 'canUseEntityManager', displayName: 'Entity Manager', category: 'features', value: 'yes' },
  { name: 'canUseMobileApp', displayName: 'Mobile App for Client Portal', category: 'features', value: 'yes' },
  { name: 'canUseFileCentre', displayName: 'File Centre', category: 'features', value: 'yes' },
  { name: 'canUseSignatures', displayName: 'Signatures', category: 'features', value: 'coming soon' },
  { name: 'canUseIntegrations', displayName: 'Integrations', category: 'integrations', value: 'all' },
  { name: 'maxESignDocuments', displayName: 'Maximum Signatures', category: 'resources', value: 'unlimited' },
] as const;

/** Monthly-equivalent for sorting yearly plans alongside monthly (ceil annual/12). */
function monthlyEquiv(annual: number): number {
  return Math.max(1, Math.ceil(annual / 12));
}

export const CMS_PLAN_CATALOG: CatalogSeedPlan[] = [
  {
    code: 'discovery',
    name: 'Discovery Plan',
    description:
      'Discover the features of Portal 360 - Low risk. Only $1',
    monthlyPrice: 1,
    annualPrice: 12,
    launchPriceMonthly: 1,
    launchPriceAnnual: 12,
    discountPercentage: 0,
    billingInterval: 'monthly',
    limits: toLimitsFromFeatures([...discoveryFeatures], {
      stripe: {
        productId: 'prod_U5sZjeH2c2DYlS',
        priceId: 'price_1TCaJJAQXAaxMP61PUoDV1v1',
        discountPriceId: null,
      },
      currency: 'aud',
      trialDays: 0,
      discountPeriod: 'forever',
      discountAmount: 0,
      signatureAllowance: '$1 per signature',
      includedIntegrations: ['Xero'],
      xpmAddonPriceMonthly: 99,
      recommendedUsersLabel: 'Solo teams',
      cmsOrder: 1,
    }),
    featuresJson: toFeaturesJson([...discoveryFeatures]),
  },
  {
    code: 'starter_monthly',
    name: 'Starter Plan',
    description:
      'The perfect plan for growing practices that want to benefit from saving 15-20 hours of admin per week',
    monthlyPrice: 49,
    annualPrice: 49 * 12,
    launchPriceMonthly: 49,
    launchPriceAnnual: 49 * 12,
    discountPercentage: 0,
    billingInterval: 'monthly',
    limits: toLimitsFromFeatures([...starterMonthlyFeatures], {
      stripe: {
        productId: 'prod_U5sYHp5mKpb2Rc',
        priceId: 'price_1TCaBnAQXAaxMP61X7bWxzJ2',
        discountPriceId: 'price_1TCaBnAQXAaxMP61NzcLVx67',
      },
      currency: 'aud',
      trialDays: 7,
      discountPeriod: '6_months',
      discountAmount: 29,
      myobFiles: 1,
      quickbooksFiles: 1,
      signatureAllowance: '10 / month',
      includedIntegrations: ['Xero', 'MYOB', 'QuickBooks'],
      xpmAddonPriceMonthly: 99,
      recommendedUsersLabel: '2-5 users',
      cmsOrder: 1,
    }),
    featuresJson: toFeaturesJson([...starterMonthlyFeatures]),
  },
  {
    code: 'professional_monthly',
    name: 'Professional Plan',
    description:
      'The perfect plan for practices ready to scale and save hundreds of hours across their staff and provide best in class customer experiences to their clients.',
    monthlyPrice: 99,
    annualPrice: 99 * 12,
    launchPriceMonthly: 99,
    launchPriceAnnual: 99 * 12,
    discountPercentage: 0,
    billingInterval: 'monthly',
    limits: toLimitsFromFeatures([...professionalMonthlyFeatures], {
      stripe: {
        productId: 'prod_U5sWGFsU33wQly',
        priceId: 'price_1TCac1AQXAaxMP61mgB5JnX2',
        discountPriceId: 'price_1TCac2AQXAaxMP61fIkY4ohc',
      },
      currency: 'aud',
      trialDays: 7,
      discountPeriod: '6_months',
      discountAmount: 49,
      myobFiles: 1,
      quickbooksFiles: 1,
      signatureAllowance: 'Unlimited',
      includedIntegrations: ['Xero', 'MYOB', 'QuickBooks'],
      xpmAddonPriceMonthly: 99,
      recommendedUsersLabel: '6-15 users',
      cmsOrder: 1,
    }),
    featuresJson: toFeaturesJson([...professionalMonthlyFeatures]),
  },
  {
    code: 'advanced_monthly',
    name: 'Advanced Plan',
    description:
      'The perfect offering for large practices, with minimal restrictions, this is perfect is you have a large number of users and want to take advantage of the whole platform.',
    monthlyPrice: 150,
    annualPrice: 150 * 12,
    launchPriceMonthly: 150,
    launchPriceAnnual: 150 * 12,
    discountPercentage: 0,
    billingInterval: 'monthly',
    limits: toLimitsFromFeatures([...advancedMonthlyFeatures], {
      stripe: {
        productId: 'prod_U5sVWxQZwmihzI',
        priceId: 'price_1TCaiSAQXAaxMP61wNE5sO8p',
        discountPriceId: 'price_1TCaiSAQXAaxMP6166Lri9DM',
      },
      currency: 'aud',
      trialDays: 7,
      discountPeriod: '6_months',
      discountAmount: 99,
      myobFiles: 1,
      quickbooksFiles: 1,
      signatureAllowance: 'Unlimited',
      includedIntegrations: ['Xero', 'MYOB', 'QuickBooks'],
      xpmAddonPriceMonthly: 99,
      recommendedUsersLabel: '16+ users',
      cmsOrder: 1,
    }),
    featuresJson: toFeaturesJson([...advancedMonthlyFeatures]),
  },
  {
    code: 'starter_yearly',
    name: 'Starter Plans',
    description: 'Starter Plan',
    monthlyPrice: monthlyEquiv(490),
    annualPrice: 490,
    launchPriceMonthly: monthlyEquiv(490),
    launchPriceAnnual: 490,
    discountPercentage: 0,
    billingInterval: 'yearly',
    limits: toLimitsFromFeatures([...starterYearlyFeatures], {
      stripe: {
        productId: 'prod_U9pIBjaPIM6zRQ',
        priceId: 'price_1TBVdVAQXAaxMP61iWJvOklA',
        discountPriceId: null,
      },
      currency: 'aud',
      trialDays: 7,
      discountPeriod: '3_months',
      discountAmount: 290,
      myobFiles: 1,
      quickbooksFiles: 1,
      signatureAllowance: '10 / month',
      includedIntegrations: ['Xero', 'MYOB', 'QuickBooks'],
      xpmAddonPriceMonthly: 99,
      recommendedUsersLabel: '2-5 users',
      cmsOrder: 5,
    }),
    featuresJson: toFeaturesJson([...starterYearlyFeatures]),
  },
  {
    code: 'professional_yearly',
    name: 'Professional Plans',
    description: 'Professional Plans for year',
    monthlyPrice: monthlyEquiv(990),
    annualPrice: 990,
    launchPriceMonthly: monthlyEquiv(990),
    launchPriceAnnual: 990,
    discountPercentage: 0,
    billingInterval: 'yearly',
    limits: toLimitsFromFeatures([...professionalYearlyFeatures], {
      stripe: {
        productId: 'prod_U9qt8zy1CTgWP3',
        priceId: 'price_1TBXBZAQXAaxMP61CAfgkQUk',
        discountPriceId: null,
      },
      currency: 'aud',
      trialDays: 7,
      discountPeriod: '3_months',
      discountAmount: 490,
      myobFiles: 1,
      quickbooksFiles: 1,
      signatureAllowance: 'Unlimited',
      includedIntegrations: ['Xero', 'MYOB', 'QuickBooks'],
      xpmAddonPriceMonthly: 99,
      recommendedUsersLabel: '6-15 users',
      cmsOrder: 1,
    }),
    featuresJson: toFeaturesJson([...professionalYearlyFeatures]),
  },
  {
    code: 'advanced_yearly',
    name: 'Advanced Plans',
    description: 'Advanced Plans for year',
    monthlyPrice: monthlyEquiv(1590),
    annualPrice: 1590,
    launchPriceMonthly: monthlyEquiv(1590),
    launchPriceAnnual: 1590,
    discountPercentage: 0,
    billingInterval: 'yearly',
    limits: toLimitsFromFeatures([...advancedYearlyFeatures], {
      stripe: {
        productId: 'prod_U9r3ixNHxhvhLn',
        priceId: 'price_1TBXLlAQXAaxMP61qgEkTJf4',
        discountPriceId: null,
      },
      currency: 'aud',
      trialDays: 7,
      discountPeriod: '3_months',
      discountAmount: 760,
      myobFiles: 1,
      quickbooksFiles: 1,
      signatureAllowance: 'Unlimited',
      includedIntegrations: ['Xero', 'MYOB', 'QuickBooks'],
      xpmAddonPriceMonthly: 99,
      recommendedUsersLabel: '16+ users',
      cmsOrder: 1,
    }),
    featuresJson: toFeaturesJson([...advancedYearlyFeatures]),
  },
];
