export type XeroAccountingSettings = {
  revenueAccountCode?: string;
  expenseAccountCode?: string;
  paymentAccountCode?: string;
  defaultSalesTaxType?: string;
  defaultPurchaseTaxType?: string;
};

const METADATA_KEY = 'xeroAccountingSettings';

export function parseXeroAccountingSettings(metadata: unknown): XeroAccountingSettings {
  const meta = (metadata ?? {}) as Record<string, unknown>;
  const raw = (meta[METADATA_KEY] ?? {}) as Record<string, unknown>;
  const str = (v: unknown) =>
    typeof v === 'string' && v.trim() ? v.trim() : undefined;
  return {
    revenueAccountCode: str(raw.revenueAccountCode),
    expenseAccountCode: str(raw.expenseAccountCode),
    paymentAccountCode: str(raw.paymentAccountCode),
    defaultSalesTaxType: str(raw.defaultSalesTaxType),
    defaultPurchaseTaxType: str(raw.defaultPurchaseTaxType),
  };
}

export function mergeXeroAccountingSettings(
  existing: unknown,
  patch: Partial<XeroAccountingSettings>,
): XeroAccountingSettings {
  const current = parseXeroAccountingSettings(existing);
  return {
    revenueAccountCode:
      patch.revenueAccountCode !== undefined
        ? patch.revenueAccountCode?.trim() || undefined
        : current.revenueAccountCode,
    expenseAccountCode:
      patch.expenseAccountCode !== undefined
        ? patch.expenseAccountCode?.trim() || undefined
        : current.expenseAccountCode,
    paymentAccountCode:
      patch.paymentAccountCode !== undefined
        ? patch.paymentAccountCode?.trim() || undefined
        : current.paymentAccountCode,
    defaultSalesTaxType:
      patch.defaultSalesTaxType !== undefined
        ? patch.defaultSalesTaxType?.trim() || undefined
        : current.defaultSalesTaxType,
    defaultPurchaseTaxType:
      patch.defaultPurchaseTaxType !== undefined
        ? patch.defaultPurchaseTaxType?.trim() || undefined
        : current.defaultPurchaseTaxType,
  };
}

export function xeroAccountingSettingsMetadataPatch(
  settings: XeroAccountingSettings,
): Record<string, unknown> {
  return { [METADATA_KEY]: settings };
}
