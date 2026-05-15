import { XMLParser } from 'fast-xml-parser';

/** SOAP/XML payload from GET AbrXmlSearch.asmx/ABRSearchByABN (see abr.business.gov.au). */
export type AbrXmlMappedResult = {
  abn: string;
  entityName: string;
  tradingName?: string;
  entityStatusCode?: string;
  entityTypeCode?: string;
  entityTypeDescription?: string;
  /** Maps to CRM entity form union */
  entityType:
    | 'Company'
    | 'Individual'
    | 'SoleTrader'
    | 'Partnership'
    | 'Trust'
    | 'SuperannuationFund'
    | 'Association'
    | 'GovernmentEntity'
    | 'JointVenture';
  gstRegistered: boolean;
  /** Normalised digits only when present (e.g. ASIC extract). */
  acn?: string;
  state?: string;
  postcode?: string;
  /** All physical addresses (current + historical), newest current first. */
  physicalAddresses: Array<{
    stateCode: string;
    postcode: string;
    effectiveFrom?: string;
    effectiveTo?: string;
    isCurrent: boolean;
  }>;
  source: 'ABR_XML';
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

/** ABR uses 0001-01-01 as "open-ended" effective-to for current rows. */
function isOpenEndedEffectiveTo(raw: unknown): boolean {
  const s = String(raw ?? '').trim();
  return s.startsWith('0001-01-01');
}

function digitsOnly(s: string, maxLen?: number): string {
  const d = s.replace(/\D/g, '');
  return typeof maxLen === 'number' ? d.slice(0, maxLen) : d;
}

export function mapAbrDescriptionToEntityType(
  description: string,
  code: string,
):
  | 'Company'
  | 'Individual'
  | 'SoleTrader'
  | 'Partnership'
  | 'Trust'
  | 'SuperannuationFund'
  | 'Association'
  | 'GovernmentEntity'
  | 'JointVenture' {
  const d = `${description} ${code}`.toLowerCase();
  if (/\btrust\b/.test(d)) return 'Trust';
  if (/\bpartnership\b/.test(d)) return 'Partnership';
  if (/\bsuper/.test(d) || /\bsmsf\b/.test(d)) return 'SuperannuationFund';
  if (/\bgovernment\b/.test(d) || /\bcrown\b/.test(d))
    return 'GovernmentEntity';
  if (/\bassociation\b/.test(d)) return 'Association';
  if (/\bindividual\b/.test(d) || /\bsole trader\b/.test(d))
    return 'SoleTrader';
  if (/\bcompany\b/.test(d) || ['PRV', 'PUB', 'PTR', 'CSV'].includes(code))
    return 'Company';
  return 'Company';
}

function extractGstRegistered(be: Record<string, unknown>): boolean {
  const gst = be.goodsAndServicesTax;
  const blocks = toArray(gst as object | object[] | undefined);
  for (const g of blocks) {
    if (!isRecord(g)) continue;
    if (isOpenEndedEffectiveTo(g.effectiveTo)) return true;
  }
  return blocks.length > 0;
}

function parsePhysicalAddresses(
  be: Record<string, unknown>,
): AbrXmlMappedResult['physicalAddresses'] {
  const raw = be.mainBusinessPhysicalAddress;
  const rows = toArray(raw as object | object[] | undefined)
    .filter(isRecord)
    .map((a) => {
      const stateCode = String(a.stateCode ?? '').trim();
      const postcode = String(a.postcode ?? '').trim();
      const effectiveFrom = a.effectiveFrom != null ? String(a.effectiveFrom) : undefined;
      const effectiveTo = a.effectiveTo != null ? String(a.effectiveTo) : undefined;
      const isCurrent = isOpenEndedEffectiveTo(effectiveTo);
      return {
        stateCode,
        postcode,
        effectiveFrom,
        effectiveTo,
        isCurrent,
      };
    })
    .filter((x) => x.stateCode || x.postcode);

  const current = rows.filter((r) => r.isCurrent);
  const rest = rows.filter((r) => !r.isCurrent);
  return [...current, ...rest];
}

/**
 * Parse XML returned by
 * GET https://abr.business.gov.au/abrxmlsearch/AbrXmlSearch.asmx/ABRSearchByABN
 */
export function parseAbrSearchByAbnXml(xml: string): AbrXmlMappedResult | null {
  const trimmed = xml.trim();
  if (!trimmed.includes('<')) return null;

  const parser = new XMLParser({
    ignoreAttributes: false,
    removeNSPrefix: true,
    isArray: (name) =>
      name === 'mainBusinessPhysicalAddress' ||
      name === 'businessEntity' ||
      name === 'otherBusinessName',
  });

  let parsed: unknown;
  try {
    parsed = parser.parse(trimmed);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) return null;

  const root =
    (parsed.ABRPayloadSearchResults as Record<string, unknown> | undefined) ??
    parsed;
  if (!isRecord(root)) return null;

  const response = root.response;
  if (!isRecord(response)) return null;

  const exc = response.exception;
  if (exc !== undefined) {
    return null;
  }

  const beRaw = response.businessEntity;
  const beList = toArray(beRaw as object | object[] | undefined).filter(
    isRecord,
  );
  const be = beList[0];
  if (!be) return null;

  const abnBlock = be.ABN;
  const abnRec = isRecord(abnBlock) ? abnBlock : null;
  const abn = abnRec
    ? digitsOnly(String(abnRec.identifierValue ?? ''), 11)
    : '';

  if (abn.length !== 11) return null;

  const mainName = isRecord(be.mainName) ? be.mainName : null;
  const entityName = String(mainName?.organisationName ?? '').trim();
  if (!entityName) return null;

  let tradingName: string | undefined;
  const obn = be.otherBusinessName;
  const obnList = toArray(obn as object | object[] | undefined).filter(
    isRecord,
  );
  const firstOther = obnList[0];
  if (firstOther && typeof firstOther.organisationName === 'string') {
    const o = firstOther.organisationName.trim();
    if (o && o !== entityName) tradingName = o;
  }

  const entityTypeBlock = isRecord(be.entityType) ? be.entityType : null;
  const entityTypeDescription = String(
    entityTypeBlock?.entityDescription ?? '',
  ).trim();
  const entityTypeCode = String(
    entityTypeBlock?.entityTypeCode ?? '',
  ).trim();

  const entityStatusBlock = isRecord(be.entityStatus) ? be.entityStatus : null;
  const entityStatusCode = String(
    entityStatusBlock?.entityStatusCode ?? '',
  ).trim();

  const gstRegistered = extractGstRegistered(be);

  let acn: string | undefined;
  if (typeof be.ASICNumber === 'string' || typeof be.ASICNumber === 'number') {
    const n = digitsOnly(String(be.ASICNumber));
    if (n.length >= 9) acn = n.slice(-9);
    else if (n.length > 0) acn = n;
  }

  const physicalAddresses = parsePhysicalAddresses(be);
  const primary =
    physicalAddresses.find((p) => p.isCurrent) ?? physicalAddresses[0];

  return {
    abn,
    entityName,
    tradingName,
    entityStatusCode: entityStatusCode || undefined,
    entityTypeCode: entityTypeCode || undefined,
    entityTypeDescription: entityTypeDescription || undefined,
    entityType: mapAbrDescriptionToEntityType(
      entityTypeDescription,
      entityTypeCode,
    ),
    gstRegistered,
    acn,
    state: primary?.stateCode,
    postcode: primary?.postcode,
    physicalAddresses,
    source: 'ABR_XML',
  };
}
