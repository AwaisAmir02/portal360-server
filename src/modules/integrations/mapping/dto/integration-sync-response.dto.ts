import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SyncedRecordListSummaryDto {
  @ApiProperty({ enum: ['XERO', 'MYOB', 'QUICKBOOKS'] })
  provider!: string;

  @ApiProperty({ example: 'Invoices' })
  resourceType!: string;

  @ApiProperty()
  externalId!: string;

  @ApiProperty({ description: 'Primary list label' })
  label!: string;

  @ApiPropertyOptional()
  sublabel?: string;

  @ApiPropertyOptional()
  status?: string;

  @ApiPropertyOptional()
  amount?: number;

  @ApiPropertyOptional()
  currency?: string;
}

export class XeroInvoiceContactRefDto {
  @ApiPropertyOptional()
  contactId?: string;

  @ApiPropertyOptional()
  name?: string;

  @ApiPropertyOptional()
  email?: string;
}

export class XeroInvoiceMappedDto {
  @ApiProperty()
  invoiceId!: string;

  @ApiPropertyOptional()
  invoiceNumber?: string;

  @ApiPropertyOptional()
  status?: string;

  @ApiPropertyOptional()
  type?: string;

  @ApiPropertyOptional()
  total?: number;

  @ApiPropertyOptional()
  amountDue?: number;

  @ApiPropertyOptional()
  subTotal?: number;

  @ApiPropertyOptional()
  totalTax?: number;

  @ApiPropertyOptional()
  currencyCode?: string;

  @ApiPropertyOptional()
  date?: string;

  @ApiPropertyOptional()
  dueDate?: string;

  @ApiPropertyOptional()
  reference?: string;

  @ApiPropertyOptional({ type: XeroInvoiceContactRefDto })
  contact?: XeroInvoiceContactRefDto;
}

export class XeroContactMappedDto {
  @ApiProperty()
  contactId!: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional()
  firstName?: string;

  @ApiPropertyOptional()
  lastName?: string;

  @ApiPropertyOptional()
  email?: string;

  @ApiPropertyOptional()
  phone?: string;

  @ApiPropertyOptional()
  contactStatus?: string;

  @ApiPropertyOptional()
  isCustomer?: boolean;

  @ApiPropertyOptional()
  isSupplier?: boolean;
}

export class XeroAccountMappedDto {
  @ApiProperty()
  accountId!: string;

  @ApiPropertyOptional()
  code?: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional()
  type?: string;

  @ApiPropertyOptional()
  status?: string;

  @ApiPropertyOptional()
  accountClass?: string;

  @ApiPropertyOptional()
  bankAccountNumber?: string;
}

export class MyobCustomerMappedDto {
  @ApiProperty()
  uid!: string;

  @ApiPropertyOptional()
  displayId?: string;

  @ApiPropertyOptional()
  companyName?: string;

  @ApiPropertyOptional()
  firstName?: string;

  @ApiPropertyOptional()
  lastName?: string;

  @ApiPropertyOptional()
  email?: string;

  @ApiPropertyOptional()
  phone?: string;

  @ApiPropertyOptional()
  active?: boolean;
}

export class QuickbooksCompanyMappedDto {
  @ApiProperty()
  realmId!: string;

  @ApiPropertyOptional()
  companyName?: string;

  @ApiPropertyOptional()
  legalName?: string;

  @ApiPropertyOptional()
  country?: string;

  @ApiPropertyOptional()
  email?: string;

  @ApiPropertyOptional()
  phone?: string;
}

export class QuickbooksCustomerMappedDto {
  @ApiProperty()
  id!: string;

  @ApiPropertyOptional()
  displayName?: string;

  @ApiPropertyOptional()
  companyName?: string;

  @ApiPropertyOptional()
  givenName?: string;

  @ApiPropertyOptional()
  familyName?: string;

  @ApiPropertyOptional()
  email?: string;

  @ApiPropertyOptional()
  active?: boolean;

  @ApiPropertyOptional()
  balance?: number;
}

export class QuickbooksInvoiceMappedDto {
  @ApiProperty()
  id!: string;

  @ApiPropertyOptional()
  docNumber?: string;

  @ApiPropertyOptional()
  txnDate?: string;

  @ApiPropertyOptional()
  dueDate?: string;

  @ApiPropertyOptional()
  totalAmt?: number;

  @ApiPropertyOptional()
  balance?: number;

  @ApiPropertyOptional()
  currencyRef?: string;

  @ApiPropertyOptional()
  customerId?: string;

  @ApiPropertyOptional()
  customerName?: string;
}

export class IntegrationRecordDetailDto {
  @ApiProperty({
    enum: [
      'xero_invoice',
      'xero_contact',
      'xero_account',
      'myob_customer',
      'myob_supplier',
      'quickbooks_company',
      'quickbooks_customer',
      'quickbooks_invoice',
    ],
  })
  kind!: string;

  @ApiPropertyOptional({ type: XeroInvoiceMappedDto })
  xeroInvoice?: XeroInvoiceMappedDto;

  @ApiPropertyOptional({ type: XeroContactMappedDto })
  xeroContact?: XeroContactMappedDto;

  @ApiPropertyOptional({ type: XeroAccountMappedDto })
  xeroAccount?: XeroAccountMappedDto;

  @ApiPropertyOptional({ type: MyobCustomerMappedDto })
  myobCustomer?: MyobCustomerMappedDto;

  @ApiPropertyOptional({ type: MyobCustomerMappedDto })
  myobSupplier?: MyobCustomerMappedDto;

  @ApiPropertyOptional({ type: QuickbooksCompanyMappedDto })
  quickbooksCompany?: QuickbooksCompanyMappedDto;

  @ApiPropertyOptional({ type: QuickbooksCustomerMappedDto })
  quickbooksCustomer?: QuickbooksCustomerMappedDto;

  @ApiPropertyOptional({ type: QuickbooksInvoiceMappedDto })
  quickbooksInvoice?: QuickbooksInvoiceMappedDto;
}

export class SyncedDataItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  externalId!: string;

  @ApiProperty({ description: 'Raw JSON from the accounting provider' })
  payload!: unknown;

  @ApiProperty()
  syncedAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiProperty({ type: SyncedRecordListSummaryDto })
  summary!: SyncedRecordListSummaryDto;

  @ApiPropertyOptional({
    type: IntegrationRecordDetailDto,
    description:
      'Strongly-typed projection when the payload matches the resource (see `kind`).',
  })
  detail?: IntegrationRecordDetailDto;
}

export class SyncedDataPageDto {
  @ApiProperty({ type: [SyncedDataItemDto] })
  items!: SyncedDataItemDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;
}
