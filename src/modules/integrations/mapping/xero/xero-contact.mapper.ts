import { isRecord, pickString } from '../json-guards';

/** Display label for Xero Contact JSON (used in invoice contact ref and contact rows). */
export function xeroContactDisplayName(p: Record<string, unknown>): string {
  return (
    pickString(p, 'Name') ||
    pickString(p, 'name') ||
    [pickString(p, 'FirstName'), pickString(p, 'LastName')]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    [pickString(p, 'firstName'), pickString(p, 'lastName')]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    pickString(p, 'EmailAddress') ||
    pickString(p, 'emailAddress') ||
    pickString(p, 'ContactID') ||
    pickString(p, 'contactID') ||
    'Contact'
  );
}

export type XeroContactMapped = {
  contactId: string;
  name: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  contactStatus?: string;
  isCustomer?: boolean;
  isSupplier?: boolean;
};

function firstPhoneNumber(p: Record<string, unknown>): string | undefined {
  const phones = p.Phones ?? p.phones;
  if (!Array.isArray(phones) || phones.length === 0) return undefined;
  const first = phones[0];
  if (!isRecord(first)) return undefined;
  return pickString(first, 'PhoneNumber') ?? pickString(first, 'phoneNumber');
}

export function mapJsonToXeroContactMapped(
  payload: unknown,
  externalId: string,
): XeroContactMapped | null {
  if (!isRecord(payload)) return null;
  const p = payload;
  const id =
    pickString(p, 'ContactID') ?? pickString(p, 'contactID') ?? externalId;
  return {
    contactId: id,
    name: xeroContactDisplayName(p),
    firstName: pickString(p, 'FirstName') ?? pickString(p, 'firstName'),
    lastName: pickString(p, 'LastName') ?? pickString(p, 'lastName'),
    email: pickString(p, 'EmailAddress') ?? pickString(p, 'emailAddress'),
    phone: firstPhoneNumber(p),
    contactStatus:
      pickString(p, 'ContactStatus') ?? pickString(p, 'contactStatus'),
    isCustomer: p.IsCustomer === true || p.isCustomer === true,
    isSupplier: p.IsSupplier === true || p.isSupplier === true,
  };
}

/** Nested Contact block on Invoice / other documents. */
export function mapNestedXeroContactRef(payload: unknown):
  | {
      contactId?: string;
      name?: string;
      email?: string;
    }
  | undefined {
  if (!isRecord(payload)) return undefined;
  const p = payload;
  return {
    contactId: pickString(p, 'ContactID'),
    name: pickString(p, 'Name') || xeroContactDisplayName(p),
    email: pickString(p, 'EmailAddress'),
  };
}
