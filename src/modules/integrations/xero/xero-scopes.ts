/**
 * Central Xero OAuth scope resolution for authorize URL, token sets, and SDK clients.
 * Set `XERO_SCOPES` to override entirely. Otherwise accounting defaults apply; add
 * `XERO_INCLUDE_PM_SCOPES=true` after your Xero app is approved for Practice Manager scopes.
 */
export const PM_READ_SCOPES = [
  'practicemanager.job.read',
  'practicemanager.client.read',
  'practicemanager.staff.read',
  'practicemanager.time.read',
].join(' ');

const ACCOUNTING_DEFAULT_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'accounting.settings',
  'accounting.transactions',
  'accounting.contacts',
].join(' ');

export function resolveXeroScopesString(): string {
  const explicit = process.env.XERO_SCOPES?.trim();
  if (explicit) return explicit;
  const includePm = process.env.XERO_INCLUDE_PM_SCOPES?.trim() === 'true';
  return includePm ? `${ACCOUNTING_DEFAULT_SCOPES} ${PM_READ_SCOPES}` : ACCOUNTING_DEFAULT_SCOPES;
}

export function resolveXeroScopesArray(): string[] {
  return resolveXeroScopesString()
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
