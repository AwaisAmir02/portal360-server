import { isRecord, pickString } from '../json-guards';

export type XeroAccountMapped = {
  accountId: string;
  code?: string;
  name: string;
  type?: string;
  status?: string;
  accountClass?: string;
  bankAccountNumber?: string;
};

export function mapJsonToXeroAccountMapped(
  payload: unknown,
  externalId: string,
): XeroAccountMapped | null {
  if (!isRecord(payload)) return null;
  const p = payload;
  const accountId = pickString(p, 'AccountID') ?? pickString(p, 'accountID') ?? externalId;
  const name = pickString(p, 'Name') ?? pickString(p, 'name') ?? accountId;
  return {
    accountId,
    code: pickString(p, 'Code') ?? pickString(p, 'code'),
    name,
    type: pickString(p, 'Type') ?? pickString(p, 'type'),
    status: pickString(p, 'Status') ?? pickString(p, 'status'),
    accountClass: pickString(p, 'Class') ?? pickString(p, 'class'),
    bankAccountNumber:
      pickString(p, 'BankAccountNumber') ?? pickString(p, 'bankAccountNumber'),
  };
}
