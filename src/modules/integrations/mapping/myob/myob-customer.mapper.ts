import { isRecord, pickString } from '../json-guards';

export type MyobCustomerMapped = {
  uid: string;
  displayId?: string;
  companyName?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  active?: boolean;
};

/** Maps MYOB Contact Customer or Supplier OData rows (overlapping fields). */
export function mapJsonToMyobCustomerMapped(
  payload: unknown,
  externalId: string,
): MyobCustomerMapped | null {
  if (!isRecord(payload)) return null;
  const p = payload;
  const uid = pickString(p, 'UID') ?? pickString(p, 'Id') ?? externalId;
  return {
    uid,
    displayId: pickString(p, 'DisplayID'),
    companyName: pickString(p, 'CompanyName'),
    firstName: pickString(p, 'FirstName'),
    lastName: pickString(p, 'LastName'),
    email: pickString(p, 'Email'),
    phone: pickString(p, 'Phone'),
    active: p.IsActive === true || pickString(p, 'IsActive') === 'True',
  };
}
