export type CatalogSeedAddon = {
  code: string;
  name: string;
  description: string;
  price: number;
  unit: string;
  metadata: Record<string, unknown>;
};

/** Standard add-ons tenants can purchase inside the portal (Settings → Usage & plan). */
export const CMS_ADDON_CATALOG: CatalogSeedAddon[] = [
  {
    code: 'extra_user_seat',
    name: 'Additional User Seat',
    description: 'Add one active team member beyond your plan allowance.',
    price: 10,
    unit: 'per user / month',
    metadata: { limitKey: 'users', incrementPerUnit: 1 },
  },
  {
    code: 'portal_access_pack',
    name: 'Portal Access Pack',
    description: 'Five additional clients with portal login access.',
    price: 25,
    unit: 'per 5 clients / month',
    metadata: { limitKey: 'clientsWithPortalAccess', incrementPerUnit: 5 },
  },
  {
    code: 'extra_storage_5gb',
    name: 'Extra Storage (5 GB)',
    description: 'Expand File Centre storage by 5 GB.',
    price: 5,
    unit: 'per 5 GB / month',
    metadata: { limitKey: 'storageGB', incrementPerUnit: 5 },
  },
  {
    code: 'extra_contacts_500',
    name: 'Contact Pack (500)',
    description: 'Add 500 CRM contacts to your workspace.',
    price: 10,
    unit: 'per 500 contacts / month',
    metadata: { limitKey: 'contacts', incrementPerUnit: 500 },
  },
  {
    code: 'ai_credits_5000',
    name: 'AI Credits Pack',
    description: '5,000 additional AI credits for automations and assistants.',
    price: 20,
    unit: 'per 5,000 credits / month',
    metadata: { limitKey: 'aiCredits', incrementPerUnit: 5000 },
  },
  {
    code: 'xpm_integration',
    name: 'XPM Integration',
    description: 'Connect Practice Manager for jobs, staff, and time sync.',
    price: 99,
    unit: 'per month',
    metadata: { feature: 'xpmIntegration' },
  },
];
