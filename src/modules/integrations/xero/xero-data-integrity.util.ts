/** Xero Marketplace data-integrity filters (contacts, accounts, items, employees). */

export function shouldSyncContactRecord(item: Record<string, unknown>): boolean {
  const status = String(
    (item as { ContactStatus?: string; contactStatus?: string }).ContactStatus ??
      (item as { contactStatus?: string }).contactStatus ??
      'ACTIVE',
  ).toUpperCase();
  return status !== 'ARCHIVED';
}

export function shouldSyncAccountRecord(item: Record<string, unknown>): boolean {
  const status = String(
    (item as { Status?: string; status?: string }).Status ??
      (item as { status?: string }).status ??
      'ACTIVE',
  ).toUpperCase();
  return status === 'ACTIVE';
}

export function shouldSyncItemRecord(item: Record<string, unknown>): boolean {
  const archived = Boolean(
    (item as { IsArchived?: boolean; isArchived?: boolean }).IsArchived ??
      (item as { isArchived?: boolean }).isArchived,
  );
  return !archived;
}

export function shouldSyncEmployeeRecord(item: Record<string, unknown>): boolean {
  return !Boolean((item as { IsArchived?: boolean }).IsArchived);
}

export function parseOrganisationBaseCurrency(org: Record<string, unknown>): string | undefined {
  const code = String(
    (org as { BaseCurrency?: string; baseCurrency?: string }).BaseCurrency ??
      (org as { baseCurrency?: string }).baseCurrency ??
      '',
  ).trim();
  return code.length === 3 ? code.toUpperCase() : undefined;
}

const BASE_CURRENCY_KEY = 'xeroBaseCurrency';

export function parseXeroBaseCurrency(metadata: unknown): string | undefined {
  const meta = (metadata ?? {}) as Record<string, unknown>;
  const code = typeof meta[BASE_CURRENCY_KEY] === 'string' ? meta[BASE_CURRENCY_KEY].trim() : '';
  return code.length === 3 ? code.toUpperCase() : undefined;
}

export function xeroBaseCurrencyMetadataPatch(code: string): Record<string, unknown> {
  return { [BASE_CURRENCY_KEY]: code.trim().toUpperCase() };
}
