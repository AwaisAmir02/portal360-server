import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CrmOwnershipOwnerTypeV2 } from '@prisma/client';

export enum EntityTypeInput {
  Company = 'Company',
  Individual = 'Individual',
  Trust = 'Trust',
}

export enum EntityStatusInput {
  Active = 'Active',
  Inactive = 'Inactive',
}

export enum BasFrequencyInput {
  Monthly = 'Monthly',
  Quarterly = 'Quarterly',
  Yearly = 'Yearly',
}

export enum ContactRoleInput {
  Director = 'Director',
  Shareholder = 'Shareholder',
  Employee = 'Employee',
  Accountant = 'Accountant',
  Other = 'Other',
}

export enum TrustSubTypeInput {
  FamilyTrust = 'FAMILY_TRUST',
  UnitTrust = 'UNIT_TRUST',
  DiscretionaryTrust = 'DISCRETIONARY_TRUST',
  HybridTrust = 'HYBRID_TRUST',
  BareTrust = 'BARE_TRUST',
  TestamentaryTrust = 'TESTAMENTARY_TRUST',
}

export class AddClientWizardEntityDto {
  @IsString()
  @IsNotEmpty()
  entityName!: string;

  @IsOptional()
  @IsString()
  tradingName?: string;

  @IsEnum(EntityTypeInput)
  entityType!: EntityTypeInput;

  @IsString()
  @IsNotEmpty()
  companyCategory!: string;

  @IsEmail()
  email!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsEnum(EntityStatusInput)
  status?: EntityStatusInput;

  @IsOptional()
  @Matches(/^\d{11}$/, { message: 'ABN must be 11 digits' })
  abn?: string;

  @IsOptional()
  @Matches(/^\d{9}$/, { message: 'ACN must be 9 digits' })
  acn?: string;

  @IsOptional()
  @IsString()
  tfn?: string;

  @IsOptional()
  @IsString()
  ausKey?: string;

  @IsOptional()
  @IsEnum(TrustSubTypeInput)
  trustSubType?: TrustSubTypeInput;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Type(() => Number)
  hourlyRate?: number;

  @IsOptional()
  @IsString()
  clientAlert?: string;

  @IsOptional()
  @IsString()
  payg?: string;

  @IsOptional()
  @IsDateString()
  incorporationDate?: string;

  @IsOptional()
  @IsString()
  street?: string;

  @IsOptional()
  @IsString()
  suburb?: string;

  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @Matches(/^\d{4}$/, { message: 'Postcode must be 4 digits' })
  postcode?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  financialYearType?: string;

  @IsOptional()
  @IsDateString()
  financialYearStart?: string;

  @IsOptional()
  @IsDateString()
  financialYearEnd?: string;

  @IsOptional()
  @IsString()
  bankName?: string;

  @IsOptional()
  @IsString()
  accountName?: string;

  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'BSB must be 6 digits' })
  bsb?: string;

  @IsOptional()
  @IsString()
  accountNumber?: string;

  @IsOptional()
  @IsBoolean()
  basEnabled?: boolean;

  @IsOptional()
  @IsEnum(BasFrequencyInput)
  basFrequency?: BasFrequencyInput;

  @IsOptional()
  @IsDateString()
  basRegistrationDate?: string;

  @IsOptional()
  @IsDateString()
  asicRegistrationDate?: string;

  @IsOptional()
  @IsDateString()
  asicLastRenewalDate?: string;

  @IsOptional()
  @IsDateString()
  asicNextRenewalDate?: string;

  @IsOptional()
  @IsBoolean()
  payrollEnabled?: boolean;

  @IsOptional()
  @IsString()
  payrollState?: string;

  @IsOptional()
  @IsString()
  payrollNumber?: string;

  @IsOptional()
  @IsBoolean()
  workcoverEnabled?: boolean;

  @IsOptional()
  @IsString()
  workcoverState?: string;

  @IsOptional()
  @IsString()
  workcoverPolicyNumber?: string;

  @IsOptional()
  @IsString()
  shareClass?: string;

  @IsOptional()
  @IsNumber()
  totalShares?: number;

  @IsOptional()
  @IsNumber()
  paidUpValue?: number;

  @IsOptional()
  @IsString()
  parentEntityId?: string;
}

export class AddClientWizardContactDto {
  @IsString()
  firstName!: string;

  @IsString()
  lastName!: string;

  @IsEmail()
  email!: string;

  @IsString()
  phone!: string;

  @IsEnum(ContactRoleInput)
  role!: ContactRoleInput;

  @IsOptional()
  @IsString()
  tfn?: string;

  @IsOptional()
  @IsString()
  din?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsBoolean()
  isPrimaryContact?: boolean;

  @IsOptional()
  @IsBoolean()
  hasPortalAccess?: boolean;

  @ValidateIf((o: AddClientWizardContactDto) => o.hasPortalAccess === true)
  @IsString()
  @IsNotEmpty()
  portalPassword?: string;
}

export class AddClientWizardOwnershipDto {
  @IsEnum(CrmOwnershipOwnerTypeV2)
  ownerType!: CrmOwnershipOwnerTypeV2;

  @IsString()
  ownerId!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  ownershipPercentage?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  shares?: number;

  @IsOptional()
  @IsString()
  shareClass?: string;
}

export class CreateAddClientWizardDto {
  @ValidateNested()
  @Type(() => AddClientWizardEntityDto)
  entity!: AddClientWizardEntityDto;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AddClientWizardContactDto)
  /** May be empty — add contacts later from the entity detail screen. */
  contacts!: AddClientWizardContactDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AddClientWizardOwnershipDto)
  ownerships!: AddClientWizardOwnershipDto[];
}
