/** Resolve Xero account code → AccountID from synced account payloads. */

export function accountIdFromSyncedPayload(
  payload: Record<string, unknown>,
  code: string,
): string | null {
  const rowCode = String(
    (payload as { Code?: string; code?: string }).Code ??
      (payload as { code?: string }).code ??
      '',
  ).trim();
  if (rowCode !== code.trim()) return null;
  const id = String(
    (payload as { AccountID?: string; accountID?: string }).AccountID ??
      (payload as { accountID?: string }).accountID ??
      '',
  ).trim();
  return id || null;
}
